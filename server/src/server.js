'use strict';

const os = require('node:os');
const { createThemeStoreApp } = require('./app');

function lanAddresses() {
  const out = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address);
    }
  }
  return out;
}

async function main() {
  const app = await createThemeStoreApp();
  const { config, auth } = app;

  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(config.port, config.host, resolve);
  });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;

  console.log('Theme Store online panel is running');
  if (config.onRender) {
    console.log(`  Public URL          : ${config.publicBaseUrl || 'not set (RENDER_EXTERNAL_URL is empty)'}`);
    if (config.publicBaseUrl) {
      console.log(`  Online panel        : ${config.publicBaseUrl}/admin/`);
      console.log(`  PS4 API base URL    : ${config.publicBaseUrl}`);
    }
    console.log(`  Listening on        : ${config.host}:${port}`);
  } else {
    console.log(`  Local online panel  : http://127.0.0.1:${port}/admin/`);
    if (config.host === '0.0.0.0' || config.host === '::') {
      for (const ip of lanAddresses()) console.log(`  Network panel/API   : http://${ip}:${port}/admin/`);
      console.log(`  PS4 API base URL    : http://<this-PC-LAN-IP>:${port}`);
    } else if (config.host === '127.0.0.1' || config.host === 'localhost') {
      console.log('  Listening on localhost only. Use HOST=0.0.0.0 to let the PS4 connect.');
    }
  }
  console.log(`  Data folder         : ${config.dataDir}`);
  console.log(`  Upload limit        : ${Math.round(config.maxUpdateBytes / 1048576)} MB per update package`);
  console.log(`  Admin username      : ${auth.username}`);
  if (auth.generatedPassword) {
    console.log(`  Admin password      : ${auth.generatedPassword}`);
    console.log('  (A private copy is saved in data/admin-credentials.txt)');
  } else if (!config.adminPassword) {
    console.log('  Admin password      : set at first start (data/admin-credentials.txt or ADMIN_PASSWORD)');
  }

  const shutdown = () => {
    console.log('\nStopping Theme Store backend...');
    app.server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Theme Store backend failed to start:', err.message);
  process.exit(1);
});
