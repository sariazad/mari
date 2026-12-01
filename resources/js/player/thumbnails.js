/**
 * Minimal Video.js plugin: hover previews on the progress bar from a sprite
 * WebVTT file (cue text = "sprite.jpg#xywh=x,y,w,h"). Relative image paths
 * are resolved against the VTT URL so they inherit its signed token path.
 */

function toSeconds(stamp) {
    const parts = stamp.trim().split(':').map(Number);
    while (parts.length < 3) {
        parts.unshift(0);
    }
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

export function parseSpriteVtt(text, baseUrl) {
    const cues = [];
    const blocks = text.replace(/\r/g, '').split(/\n\n+/);

    for (const block of blocks) {
        const lines = block.split('\n').filter(Boolean);
        const timing = lines.findIndex((line) => line.includes('-->'));
        if (timing === -1 || !lines[timing + 1]) {
            continue;
        }

        const [start, end] = lines[timing].split('-->').map((s) => toSeconds(s.split(' ').filter(Boolean)[0] ?? s));
        const target = lines[timing + 1].trim();
        const [path, hash] = target.split('#');
        const match = /xywh=(\d+),(\d+),(\d+),(\d+)/.exec(hash || '');
        if (!match) {
            continue;
        }

        cues.push({
            start,
            end,
            url: new URL(path, baseUrl).toString(),
            x: Number(match[1]),
            y: Number(match[2]),
            w: Number(match[3]),
            h: Number(match[4]),
        });
    }

    return cues;
}

export function registerThumbnails(videojs) {
    if (videojs.getPlugin('mariThumbnails')) {
        return;
    }

    videojs.registerPlugin('mariThumbnails', function mariThumbnails({ src }) {
        const player = this;

        player.ready(async () => {
            let cues = [];
            try {
                const response = await fetch(src, { credentials: 'same-origin' });
                if (!response.ok) {
                    return;
                }
                cues = parseSpriteVtt(await response.text(), new URL(src, window.location.href).toString());
            } catch {
                return;
            }

            const progress = player.controlBar?.progressControl;
            if (!cues.length || !progress) {
                return;
            }

            const holder = document.createElement('div');
            holder.className = 'mari-thumb';
            progress.el().appendChild(holder);

            const show = (event) => {
                const duration = player.duration();
                if (!duration || !Number.isFinite(duration)) {
                    return;
                }
                const rect = progress.el().getBoundingClientRect();
                const ratio = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
                const time = ratio * duration;
                const cue = cues.find((c) => time >= c.start && time < c.end) ?? cues[cues.length - 1];

                holder.style.width = `${cue.w}px`;
                holder.style.height = `${cue.h}px`;
                holder.style.backgroundImage = `url("${cue.url}")`;
                holder.style.backgroundPosition = `-${cue.x}px -${cue.y}px`;

                const left = Math.min(Math.max(event.clientX - rect.left - cue.w / 2, 0), rect.width - cue.w);
                holder.style.left = `${left}px`;
                holder.style.display = 'block';
            };

            progress.on('mousemove', show);
            progress.on('mouseout', () => {
                holder.style.display = 'none';
            });
        });
    });
}
