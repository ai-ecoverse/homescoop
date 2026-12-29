const SETUP = `create virtual table docs using fts5(title, body, tokenize='porter unicode61', prefix='2 3');
insert into docs values
 ('Apples', 'The quick brown fox eats red apples in the orchard'),
 ('Pears', 'A slow brown bear prefers green pears'),
 ('Foxes', 'Foxes and bears share the orchard at night');
create table notes(id integer primary key, t text);
create virtual table search using fts5(t, content='notes', content_rowid='id');
create trigger notes_ai after insert on notes begin
  insert into search(rowid, t) values (new.id, new.t);
end;
create trigger notes_ad after delete on notes begin
  insert into search(search, rowid, t) values ('delete', old.id, old.t);
end;
create trigger notes_au after update on notes begin
  insert into search(search, rowid, t) values ('delete', old.id, old.t);
  insert into search(rowid, t) values (new.id, new.t);
end;
with recursive n(i) as (select 1 union all select i + 1 from n where i < 3000)
insert into notes select i, 'row ' || i || ' ' || case i % 3 when 0 then 'fizz' when 1 then 'wizard' else 'willow' end || ' ' || case i % 5 when 0 then 'buzz' else 'bus' end from n;
`;

const titles = (query, order = 'rowid') => `select group_concat(title) from (select title from docs where docs match '${query}' order by ${order});`;

export default async function fts5(ctx) {
  const { assert } = ctx;
  const cwd = '/home/fts';
  await ctx.write(`${cwd}/.keep`, '');
  const sql = async (statement, stdin) => {
    const r = await ctx.run(['sqlite3', 'docs.db', ...(stdin ? [] : [statement])], { cwd, ...(stdin && { stdin }) });
    assert.equal(r.status, 0, `${statement}: rc ${r.status}\n${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, '', `${statement}: stderr ${r.stderr}`);
    return r.stdout;
  };
  const gives = async (statement, want, what) => assert.equal(await sql(statement), `${want}\n`, what);

  assert.equal(await sql('setup', SETUP), '');

  await gives(titles('orchard'), 'Apples,Foxes', 'a word');
  await gives(titles('or*'), 'Apples,Foxes', 'a prefix');
  await gives(titles('NEAR(quick fox, 3)'), 'Apples', 'NEAR');
  await gives(titles('title:foxes'), 'Foxes', 'one column');
  await gives(titles('brown NOT bear'), 'Apples', 'NOT');
  await gives(titles('"brown bear"'), 'Pears', 'a phrase');
  await gives(titles('fox', 'rank'), 'Foxes,Apples', 'the best match first');
  await gives("select highlight(docs, 1, '[', ']') from docs where docs match 'red';", 'The quick brown fox eats [red] apples in the orchard', 'highlight()');
  await gives("select snippet(docs, 1, '<', '>', '...', 4) from docs where docs match 'pears';", '...bear prefers green <pears>', 'snippet()');
  await gives("select bm25(docs) < 0 from docs where docs match 'pears';", '1', 'bm25()');

  await sql("update docs set body = 'A quick brown bear prefers yellow plums' where title = 'Pears';");
  await gives("select (select count(*) from docs where docs match 'green'), (select count(*) from docs where docs match 'plums');", '0|1', 'an update replaces the words of the row');
  await sql("delete from docs where title = 'Foxes';");
  await gives("select (select count(*) from docs where docs match 'night'), (select count(*) from docs);", '0|2', 'a delete removes them');
  await gives("begin; insert into docs values ('Temp', 'orchard'); rollback; select count(*) from docs where docs match 'orchard';", '1', 'a rollback');

  await gives("select (select count(*) from search where search match 'fizz AND buzz'), (select count(*) from search where search match 'wi*');", '200|2000', 'external content, 3000 rows');
  await sql("update notes set t = 'row changed fizz' where id % 100 = 1; delete from notes where id % 7 = 0;");
  await gives("select (select count(*) from search where search match 'changed'), (select count(*) from search where search match 'fizz'), (select count(*) from notes where t like '%fizz%');", '26|875|875', 'external content after updates and deletes');
  await sql("insert into search(search) values ('optimize'); insert into search(search) values ('integrity-check'); insert into docs(docs) values ('integrity-check'); insert into docs(docs) values ('rebuild');");
  await gives(titles('brown'), 'Apples,Pears', 'after a rebuild');
  await gives("create virtual table words using fts5vocab(docs, 'row'); select group_concat(term || ' ' || doc) from words where term in ('brown', 'plum');", 'brown 2,plum 1', 'fts5vocab');
  await gives("begin; insert into docs values ('Plums', 'yellow plums in the orchard'); select group_concat(title) from (select title from docs where docs match 'orchard' order by title); commit;", 'Apples,Plums', 'a search in the transaction that adds a row');
  await gives(titles('orchard', 'rank'), 'Plums,Apples', 'the best match first after it');
  await gives('pragma integrity_check;', 'ok');

  assert.equal(await sql('select distinct typeof(docs) from docs;'), 'null\n', "the build has upstream's FTS5 fixes: the column named after the table is NULL in SQL");

  const notices = await ctx.read('/node_modules/@ai-ecoverse/wasm-sqlite3/THIRD-PARTY-NOTICES.md');
  for (const [cve, commit] of [['CVE-2026-161338', '775866a8b0cc2640e487c8cea2eefb084a642273'], ['CVE-2026-161339', '106755d1166e88aeb9bb2e97647514871af46204']]) {
    assert.ok(notices.includes(`${cve}  ${commit}`), `THIRD-PARTY-NOTICES.md names upstream's fix for ${cve}`);
  }
}
