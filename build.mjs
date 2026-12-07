import { cp, mkdir } from 'node:fs/promises';

const output = new URL('./dist/', import.meta.url);
const vendor = new URL('vendor/', output);
const pdf = new URL('./node_modules/pdfjs-dist/', import.meta.url);

await mkdir(vendor, {recursive:true});
for (const name of ['index.html','style.css','app.mjs','manifest.webmanifest','icon-192.png','icon-512.png']) {
  await cp(new URL(name, import.meta.url), new URL(name, output));
}
for (const script of ['pdf','pdf.worker']) {
  await cp(new URL('legacy/build/' + script + '.min.mjs', pdf), new URL(script + '.mjs', vendor));
}
for (const name of ['cmaps','iccs','standard_fonts','wasm','LICENSE']) {
  await cp(new URL(name, pdf), new URL(name, vendor), {recursive:true});
}

