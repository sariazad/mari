<?php

namespace App\Media;

/**
 * Produces one H.264/AAC MP4 rendition with keyframes aligned across the
 * whole ladder (fixed GOP + forced keyframes every gop_seconds), which is
 * what lets a single CMAF set switch cleanly between qualities.
 */
class FfmpegTranscoder
{
    public function __construct(
        private readonly ProcessRunner $runner,
        private readonly EncoderSelector $encoders,
    ) {}

    /**
     * @param  callable(int $percent): void|null  $onProgress
     * @return string the encoder that was used
     */
    public function transcode(
        string $input,
        string $output,
        int $width,
        int $height,
        int $videoKbps,
        ProbeResult $probe,
        ?callable $onProgress = null,
    ): string {
        $encoder = $this->encoders->encoder();
        $gopSeconds = (int) config('mari.transcode.gop_seconds', 2);
        $gop = max(1, (int) round($probe->frameRate * $gopSeconds));

        $filters = [];
        if ($probe->interlaced) {
            // Tape transfers are usually interlaced; one frame per frame keeps
            // the frame rate (and therefore the GOP maths) unchanged.
            $filters[] = 'yadif=mode=send_frame:parity=auto:deint=interlaced';
        }
        $filters[] = "scale={$width}:{$height}:flags=lanczos";
        $filters[] = 'setsar=1';
        $filters[] = 'format=yuv420p';

        $command = [config('mari.transcode.ffmpeg'), '-hide_banner', '-nostdin', '-y'];

        if (preg_match('#^https?://#', $input)) {
            $command = array_merge($command, ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '30']);
        }

        $command = array_merge($command, [
            '-i', $input,
            '-map', '0:v:0',
        ]);

        if ($probe->hasAudio) {
            $command = array_merge($command, ['-map', '0:a:0']);
        }

        $command = array_merge(
            $command,
            ['-vf', implode(',', $filters)],
            $this->encoders->videoArguments($encoder, $videoKbps, $gop),
            ['-force_key_frames', "expr:gte(t,n_forced*{$gopSeconds})"],
        );

        if ($probe->hasAudio) {
            $command = array_merge($command, [
                '-c:a', 'aac',
                '-b:a', config('mari.transcode.audio_bitrate_kbps', 128).'k',
                '-ac', '2',
                '-ar', '48000',
            ]);
        }

        $command = array_merge($command, [
            '-map_metadata', '-1',
            '-movflags', '+faststart',
            '-progress', 'pipe:1',
            '-nostats',
            '-loglevel', 'error',
            $output,
        ]);

        $durationUs = max(1, (int) ($probe->duration * 1_000_000));
        $lastReported = -1;

        $this->runner->run(
            $command,
            timeout: (int) config('mari.transcode.timeout_seconds', 21000),
            onStdoutLine: function (string $line) use ($durationUs, &$lastReported, $onProgress): void {
                if (! $onProgress || ! str_starts_with($line, 'out_time_us=')) {
                    return;
                }
                $us = (int) substr($line, strlen('out_time_us='));
                $percent = (int) min(99, max(0, floor($us * 100 / $durationUs)));
                if ($percent >= $lastReported + 5) {
                    $lastReported = $percent;
                    $onProgress($percent);
                }
            },
        );

        return $encoder;
    }
}
