<?php

namespace App\Media;

use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Picks NVENC when a working NVIDIA GPU is present, libx264 otherwise.
 * Detection runs a tiny real encode once per worker process.
 */
class EncoderSelector
{
    public const NVENC = 'h264_nvenc';

    public const X264 = 'libx264';

    private ?string $detected = null;

    public function __construct(private readonly ProcessRunner $runner) {}

    public function encoder(): string
    {
        $mode = strtolower((string) config('mari.transcode.encoder', 'auto'));

        return match ($mode) {
            'nvenc' => self::NVENC,
            'x264' => self::X264,
            default => $this->detected ??= $this->detect(),
        };
    }

    private function detect(): string
    {
        try {
            $this->runner->run([
                config('mari.transcode.ffmpeg'),
                '-hide_banner', '-nostdin', '-loglevel', 'error',
                '-f', 'lavfi', '-i', 'testsrc2=size=256x144:rate=25:duration=0.5',
                '-c:v', self::NVENC,
                '-f', 'null', '-',
            ], timeout: 30);

            Log::info('Mari transcoder: NVENC available, using GPU encoding.');

            return self::NVENC;
        } catch (Throwable) {
            return self::X264;
        }
    }

    /**
     * Encoder-specific arguments for a constrained-VBR H.264 rendition.
     *
     * @return list<string>
     */
    public function videoArguments(string $encoder, int $kbps, int $gop): array
    {
        $common = [
            '-b:v', $kbps.'k',
            '-maxrate', (int) round($kbps * 1.07).'k',
            '-bufsize', ($kbps * 2).'k',
            '-g', (string) $gop,
            '-keyint_min', (string) $gop,
            '-pix_fmt', 'yuv420p',
            '-profile:v', 'high',
        ];

        if ($encoder === self::NVENC) {
            return array_merge(['-c:v', self::NVENC, '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-forced-idr', '1'], $common);
        }

        return array_merge([
            '-c:v', self::X264,
            '-preset', (string) config('mari.transcode.x264_preset', 'veryfast'),
            '-sc_threshold', '0',
        ], $common);
    }
}
