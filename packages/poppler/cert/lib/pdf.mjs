const PDF_VERSION = '1.7';

export function pdf(objects, info) {
  const all = info ? [...objects, { dict: info }] : objects;
  const chunks = [Buffer.from(`%PDF-${PDF_VERSION}\n`)];
  let length = chunks[0].length;
  const offsets = all.map(({ dict, stream }, i) => {
    const at = length;
    const body = stream
      ? Buffer.concat([Buffer.from(`${i + 1} 0 obj\n<< ${dict} /Length ${stream.length} >>\nstream\n`, 'latin1'), stream, Buffer.from('\nendstream\nendobj\n')])
      : Buffer.from(`${i + 1} 0 obj\n<< ${dict} >>\nendobj\n`, 'latin1');
    chunks.push(body);
    length += body.length;
    return at;
  });
  const size = all.length + 1;
  chunks.push(Buffer.from([
    `xref\n0 ${size}\n0000000000 65535 f \n`,
    ...offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${size} /Root 1 0 R${info ? ` /Info ${size - 1} 0 R` : ''} >>\nstartxref\n${length}\n%%EOF\n`,
  ].join('')));
  return Buffer.concat(chunks);
}
