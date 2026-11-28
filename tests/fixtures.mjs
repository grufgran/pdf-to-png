const bytes = (value) => Buffer.from(value, 'ascii');

function stream(content, properties = '') {
  return Buffer.concat([
    bytes(`<< /Length ${content.length} ${properties} >>\nstream\n`), content, bytes('\nendstream'),
  ]);
}

export function makePdf(sizes = [[144, 216]], { scan = false, encrypted = false } = {}) {
  const objects = [bytes('<< /Type /Catalog /Pages 2 0 R >>'), null];
  const font = scan
    ? stream(Buffer.from([255, 0, 0, 0, 0, 255, 0, 150, 0, 0, 0, 0]),
      '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8')
    : bytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push(font);
  const kids = [];
  for (const [width, height, rotation = 0] of sizes) {
    const page = objects.length + 1;
    kids.push(`${page} 0 R`);
    const resource = scan ? '/XObject << /Scan 3 0 R >>' : '/Font << /F1 3 0 R >>';
    objects.push(bytes(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Rotate ${rotation} /Resources << ${resource} >> /Contents ${page + 1} 0 R >>`));
    const content = scan ? 'q 72 0 0 72 16 16 cm /Scan Do Q' : '0.2 0.4 0.8 rg 16 16 72 36 re f BT /F1 12 Tf 16 64 Td (Synthetic page) Tj ET';
    objects.push(stream(bytes(content)));
  }
  objects[1] = bytes(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`);

  // A synthetic R2 encryption dictionary whose keys reject the default empty password.
  let encryption = '';
  if (encrypted) {
    const key = '12'.repeat(32);
    objects.push(bytes(`<< /Filter /Standard /V 1 /R 2 /O <${key}> /U <${key}> /P -4 >>`));
    encryption = `/Encrypt ${objects.length} 0 R /ID [<${key}> <${key}>]`;
  }
  const parts = [bytes('%PDF-1.4\n')];
  let offset = parts[0].length;
  const offsets = ['0000000000 65535 f \n'];
  for (const [index, object] of objects.entries()) {
    const part = Buffer.concat([bytes(`${index + 1} 0 obj\n`), object, bytes('\nendobj\n')]);
    parts.push(part);
    offsets.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
    offset += part.length;
  }
  parts.push(bytes(`xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R ${encryption} >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(parts);
}

export function pdfFile(name, sizes, options) {
  return { name, mimeType: 'application/pdf', buffer: makePdf(sizes, options) };
}
