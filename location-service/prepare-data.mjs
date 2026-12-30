import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const temporaryDirectory = mkdtempSync(join(tmpdir(), 'harmonise-geonames-'));
const archive = join(temporaryDirectory, 'GB.zip');
try {
  execFileSync('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '3',
    '--max-time', '120', 'https://download.geonames.org/export/zip/GB.zip', '--output', archive],
  { stdio: 'inherit' });
  const contents = execFileSync('unzip', ['-p', archive, 'GB.txt'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const records = contents.split(/\r?\n/).map(line => line.split('\t'))
    .filter(row => row[0] === 'GB' && row[4] === 'NIR' && row[1] && row[2])
    .map(row => ({ outcode: row[1].trim().toUpperCase(), name: row[2].trim() }));
  if (!records.length || !records.some(record => record.name === 'Belfast')) {
    throw new Error('GeoNames archive contains no expected Northern Ireland records');
  }
  mkdirSync(new URL('./data/', import.meta.url), { recursive: true });
  writeFileSync(new URL('./data/ni-postcodes.json', import.meta.url), JSON.stringify(records));
  console.log(`Prepared ${records.length} Northern Ireland place/outcode records.`);
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
