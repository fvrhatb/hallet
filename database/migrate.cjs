const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { connect } = require('./connection.cjs');
const { ensureGalleryCategories } = require('./service-gallery-defaults.cjs');

// The initial migrations contain only plain CREATE TABLE statements, each
// ending on its own line with ENGINE and a semicolon. Never split quoted text.
function loadSteps() {
  const dir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(dir).filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
  const steps = [];
  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n');
    const chunks = sql.split(/;[ \t]*(?=\n|$)/);
    for (const chunk of chunks) {
      const statement = chunk.replace(/^\s*--[^\n]*$/gm, '').trim();
      if (!statement) continue;
      const match = /^CREATE TABLE\s+`?([a-z][a-z0-9_]*)`?\s*\(/i.exec(statement);
      if (!match || statement.includes(';') || steps.some(step => step.table === match[1])) {
        throw new Error('Beklenmeyen veya yinelenen şema adımı: ' + file);
      }
      const hash = createHash('sha256').update(statement).digest('hex');
      steps.push({ file, table: match[1], hash, statement });
    }
  }
  if (!steps.length) throw new Error('Uygulanacak şema bulunamadı.');
  return steps;
}

async function run() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== '--apply')) throw new Error('Kullanım: node migrate.cjs [--apply]');
  const apply = args.includes('--apply');
  const connection = await connect();
  try {
    const [server] = await connection.query('SELECT DATABASE() AS db, VERSION() AS version, @@character_set_database AS charset, @@collation_database AS db_collation');
    const [tls] = await connection.query("SHOW SESSION STATUS LIKE 'Ssl_version'");
    console.log('Hedef:', server, tls.Value);
    if (!tls.Value || !server.version.includes('MariaDB') || server.charset !== 'utf8mb4') throw new Error('MariaDB, utf8mb4 ve TLS gerekli.');
    const [lock] = await connection.query("SELECT GET_LOCK(CONCAT('hallet.ddl.', DATABASE()), 10) AS acquired");
    if (Number(lock.acquired) !== 1) throw new Error('Şema kilidi alınamadı.');
    const objects = await connection.query('SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()');
    const names = new Set(objects.map(row => row.name));
    console.log('Mevcut nesneler:', [...names].join(', ') || '(boş)');
    const ledger = 'hallet_schema_migrations';
    const applied = names.has(ledger) ? await connection.query('SELECT table_name, migration_file, checksum FROM hallet_schema_migrations') : [];
    const steps = loadSteps();
    for (const row of applied) {
      const step = steps.find(candidate => candidate.table === row.table_name);
      if (!step || step.hash !== row.checksum || step.file !== row.migration_file || !names.has(step.table)) {
        throw new Error('Kayıtlı migration ile dosya/tablo uyuşmuyor: ' + row.table_name);
      }
    }
    const pending = steps.filter(step => !applied.some(row => row.table_name === step.table));
    for (const step of pending) {
      if (names.has(step.table)) throw new Error('Kayıtsız mevcut tablo, inceleme gerekli: ' + step.table);
    }
    console.log('Uygulanmış:', applied.length, 'Bekleyen:', pending.length);
    if (!apply) return;
    if (!names.has(ledger)) {
      await connection.query(`CREATE TABLE hallet_schema_migrations (
        table_name VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        migration_file VARCHAR(128) CHARACTER SET ascii NOT NULL,
        checksum CHAR(64) CHARACTER SET ascii NOT NULL,
        applied_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6))
      ) ENGINE=InnoDB`);
    }
    for (const step of pending) {
      await connection.query(step.statement);
      await connection.query('INSERT INTO hallet_schema_migrations (table_name, migration_file, checksum) VALUES (?, ?, ?)', [step.table, step.file, step.hash]);
      console.log('Oluşturuldu:', step.table);
    }
    if (steps.some(step => step.table === 'service_gallery_categories')) await ensureGalleryCategories(connection);
  } finally {
    // Closing the session also releases its named migration lock.
    await connection.end();
  }
}

run().catch(error => {
  console.error(error.code || 'SCHEMA_ERROR', error.text || error.message);
  process.exitCode = 1;
});
