const {createServer}=require('./app.cjs');

// Passenger loads the startup file through require(), then intercepts listen().
createServer().listen(Number(process.env.PORT||3000),process.env.HALLET_BIND_HOST||'127.0.0.1');
