const SCHEMA = `digraph schema {
  rankdir=LR; node [shape=record, fontsize=10];
  users [label="users|{<id> id|integer}|{<mail> email|text}|{<org> org_id|integer}"];
  orgs [label="orgs|{<id> id|integer}|{name|text}"];
  orders [label="orders|{<id> id|integer}|{<user> user_id|integer}|{total|numeric}"];
  items [label="items|{<order> order_id|integer}|{<product> product_id|integer}|{qty|integer}"];
  products [label="products|{<id> id|integer}|{title|text}"];
  users:org -> orgs:id [label="belongs to"];
  orders:user -> users:id;
  items:order -> orders:id;
  items:product -> products:id [style=dashed];
}
`;

const ARCHITECTURE = `digraph architecture {
  compound=true; node [shape=box, style=rounded];
  browser [shape=ellipse]; mobile [shape=ellipse];
  { rank=same; browser; mobile }
  subgraph cluster_edge { label="Edge"; style=filled; color=lightgrey; cdn; waf; cdn -> waf; }
  subgraph cluster_app {
    label="Application";
    subgraph cluster_api { label="API"; gateway; auth; gateway -> auth; }
    subgraph cluster_jobs { label="Jobs"; queue [shape=cylinder]; worker; queue -> worker; }
    gateway -> queue;
  }
  subgraph cluster_data { label="Data"; db [shape=cylinder]; cache [shape=cylinder]; }
  { rank=sink; metrics [shape=note]; }
  browser -> cdn; mobile -> cdn; waf -> gateway [lhead=cluster_app];
  auth -> db; worker -> db; gateway -> cache; worker -> metrics;
}
`;

const STATES = `digraph order_states {
  node [shape=circle, fixedsize=true, width=1];
  start [shape=point, width=0.2]; done [shape=doublecircle];
  start -> cart; cart -> cart [label="add"]; cart -> paid [label="pay", weight=3];
  paid -> packed [weight=3]; packed -> sent [weight=3]; sent -> done [label="delivered", weight=3];
  paid -> refunded [label="cancel"]; sent -> refunded [label="return", constraint=false]; refunded -> done;
  { rank=same; paid; refunded }
}
`;

export default async function diagrams(ctx) {
  const { assert } = ctx;
  const layout = async (name, dot) => {
    const json = await ctx.run(['dot', '-Tjson'], { stdin: dot });
    assert.equal(json.status, 0, `${name}: rc ${json.status}\n${json.stderr}`);
    assert.equal(json.stderr, '', `${name}: stderr ${json.stderr}`);
    const svg = await ctx.run(['dot', '-Tsvg'], { stdin: dot });
    assert.equal(svg.status, 0, `${name} -Tsvg: rc ${svg.status}\n${svg.stderr}`);
    const graph = JSON.parse(json.stdout);
    const nodes = new Map(graph.objects.filter((o) => o.pos).map((o) => [o.name, o]));
    const boxes = new Map(graph.objects.filter((o) => o.name.startsWith('cluster')).map((o) => [o.name, o.bb.split(',').map(Number)]));
    const at = (n) => nodes.get(n).pos.split(',').map(Number);
    const inside = (n, c) => {
      const [[x, y], [x0, y0, x1, y1]] = [at(n), boxes.get(c)];
      return x > x0 && x < x1 && y > y0 && y < y1;
    };
    assert.equal((svg.stdout.match(/class="node"/g) ?? []).length, nodes.size, `${name}: the SVG has every node`);
    assert.equal((svg.stdout.match(/class="edge"/g) ?? []).length, graph.edges.length, `${name}: the SVG has every edge`);
    for (const e of graph.edges) assert.match(e.pos, /^(?:[se],)?[-\d.]+,/, `${name}: an edge has a line`);
    return { nodes, boxes, at, inside, edges: graph.edges };
  };

  const schema = await layout('schema', SCHEMA);
  assert.deepEqual([...schema.nodes.keys()].sort(), ['items', 'orders', 'orgs', 'products', 'users']);
  assert.equal(schema.edges.length, 4);
  for (const [name, fields] of Object.entries({ users: 7, orgs: 5, orders: 7, items: 7, products: 5 })) {
    assert.equal(schema.nodes.get(name).rects.split(' ').length, fields, `the record ${name} has a box for each field`);
  }
  assert.ok(schema.at('items')[0] < schema.at('orders')[0] && schema.at('orders')[0] < schema.at('users')[0] && schema.at('users')[0] < schema.at('orgs')[0], 'the tables stand left to right');

  const arch = await layout('architecture', ARCHITECTURE);
  assert.equal(arch.nodes.size, 11);
  assert.equal(arch.edges.length, 11);
  for (const [cluster, members] of Object.entries({
    cluster_edge: ['cdn', 'waf'],
    cluster_app: ['gateway', 'auth', 'queue', 'worker'],
    cluster_api: ['gateway', 'auth'],
    cluster_jobs: ['queue', 'worker'],
    cluster_data: ['db', 'cache'],
  })) {
    assert.deepEqual([...arch.nodes.keys()].filter((n) => arch.inside(n, cluster)).sort(), members.sort(), `the box of ${cluster} holds its own nodes`);
  }
  assert.equal(arch.at('browser')[1], arch.at('mobile')[1], 'rank=same');
  assert.equal(Math.min(...[...arch.nodes.keys()].map((n) => arch.at(n)[1])), arch.at('metrics')[1], 'rank=sink is the lowest');

  const states = await layout('states', STATES);
  assert.equal(states.nodes.size, 7);
  assert.equal(states.edges.length, 9);
  assert.equal(states.at('paid')[1], states.at('refunded')[1], 'rank=same');
  const down = ['start', 'cart', 'paid', 'packed', 'sent', 'done'].map((n) => states.at(n)[1]);
  assert.deepEqual(down, [...down].sort((a, b) => b - a), 'the states stand top to bottom');

  const wasm = await ctx.readBytes(`/node_modules/${ctx.npmName}/bin/dot.wasm`);
  assert.ok(wasm?.includes('using the first'), "dot.wasm is built with upstream's fixes in lib/dotgen/rank.c");
}
