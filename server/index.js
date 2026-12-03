// مرئي — تشغيل الخادم:  node server/index.js   (PORT, APP_SECRET, PUBLIC_URL, MEDIA_DIR في .env)
import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';

const app = createApp();
const scheme = config.tls ? 'https' : 'http';
app.server.listen(config.port, config.host, () => {
    console.log(JSON.stringify({ t: new Date().toISOString(), msg: `mari on ${scheme}://${config.host}:${config.port}`, public: config.publicUrl, media: config.mediaDir }));
});
// تحويل http → https عند تشغيل مرئي بشهادته مباشرة (بدون nginx)
let redirect = null;
if (config.tls && config.httpRedirectPort) {
    const target = new URL(config.publicUrl);
    redirect = http.createServer((req, res) => {
        if (req.url === '/healthz') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}'); }
        res.writeHead(301, { Location: `https://${target.host}${req.url}` });
        res.end();
    }).listen(config.httpRedirectPort, config.host);
}

const stop = () => {
    redirect?.close();
    app.close();
    process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
