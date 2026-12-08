const maria = require('mariadb');
const net = require('node:net');
const {readFileSync} = require('node:fs');
const os = require('node:os');

async function connect() {
  for (const key of ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) {
    if (!process.env[key]) throw new Error('Eksik ortam değişkeni: ' + key);
  }
  const port = Number(process.env.DB_PORT || 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Geçersiz DB_PORT.');
  const caFile = process.env.DB_SSL_CA_FILE;
  const options = {
    host: process.env.DB_HOST,
    port,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    ssl: caFile ? {ca: readFileSync(caFile)} : true,
    charset: 'utf8mb4',
    timezone: '+00:00',
    connectTimeout: 10000,
    socketTimeout: 30000
  };
  const localInterface = process.env.DB_LOCAL_INTERFACE;
  if (localInterface) {
    const source = os.networkInterfaces()[localInterface]?.find(address => address.family === 'IPv4' && !address.internal);
    if (!source) throw new Error('MySQL için seçilen yerel ağ arayüzünde IPv4 adresi yok.');
    options.stream = () => net.createConnection({host:options.host, port, family:4, localAddress:source.address});
  }
  const connection = await maria.createConnection(options);
  try {
    await connection.query("SET SESSION time_zone = '+00:00'");
    await connection.query("SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@sql_mode,''), 'STRICT_ALL_TABLES')");
    return connection;
  } catch (error) {
    await connection.end();
    throw error;
  }
}

module.exports = { connect };
