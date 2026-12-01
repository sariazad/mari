<?php

namespace App\Media;

/**
 * Shaka Packager → one set of CMAF (fMP4) segments referenced by both an HLS
 * master playlist and a DASH manifest. Nothing is stored twice.
 *
 * Output layout (relative to the output directory):
 *   master.m3u8, manifest.mpd
 *   v{height}.m3u8, v{height}/init.mp4, v{height}/{n}.m4s
 *   audio.m3u8,  audio/init.mp4,  audio/{n}.m4s
 */
class CmafPackager
{
    public const HLS_MASTER = 'master.m3u8';

    public const DASH_MANIFEST = 'manifest.mpd';

    public function __construct(private readonly ProcessRunner $runner) {}

    /**
     * @param  array<int, string>  $videoInputs  height => local mp4 path
     * @param  string|null  $audioInput  local mp4 path carrying the audio track
     */
    public function package(array $videoInputs, ?string $audioInput, string $outputDir): void
    {
        ksort($videoInputs);

        $descriptors = [];
        foreach ($videoInputs as $height => $path) {
            $descriptors[] = implode(',', [
                'in='.$path,
                'stream=video',
                "init_segment=v{$height}/init.mp4",
                "segment_template=v{$height}/\$Number\$.m4s",
                "playlist_name=v{$height}.m3u8",
                "iframe_playlist_name=v{$height}_iframe.m3u8",
            ]);
        }

        if ($audioInput !== null) {
            $descriptors[] = implode(',', [
                'in='.$audioInput,
                'stream=audio',
                'init_segment=audio/init.mp4',
                'segment_template=audio/$Number$.m4s',
                'playlist_name=audio.m3u8',
                'hls_group_id=audio',
                'hls_name=main',
            ]);
        }

        $segment = (string) config('mari.transcode.segment_seconds', 4);

        $this->runner->run(
            array_merge(
                [config('mari.transcode.packager')],
                $descriptors,
                [
                    '--segment_duration', $segment,
                    '--fragment_duration', $segment,
                    '--hls_playlist_type', 'VOD',
                    // Segment templates otherwise produce a "dynamic" (live) MPD.
                    '--generate_static_live_mpd',
                    '--hls_master_playlist_output', self::HLS_MASTER,
                    '--mpd_output', self::DASH_MANIFEST,
                ],
            ),
            cwd: $outputDir,
            timeout: 7200,
        );
    }
}
