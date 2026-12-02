// مرئي — تشغيل الخادم:  node server/index.js   (PORT, APP_SECRET, PUBLIC_URL, MEDIA_DIR في .env)
import { config } from './config.js';
import { createApp } from './app.js';

const app = createApp();
app.server.listen(config.port, config.host, () => {
    console.log(JSON.stringify({ t: new Date().toISOString(), msg: `mari on http://${config.host}:${config.port}`, public: config.publicUrl, media: config.mediaDir }));
});

const stop = () => {
    app.close();
    process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
