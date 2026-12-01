<?php

namespace App\Media;

use App\Media\Contracts\MediaProber;
use App\Media\Exceptions\MediaCommandFailed;

class FfprobeProber implements MediaProber
{
    public function __construct(private readonly ProcessRunner $runner) {}

    public function probe(string $input): ProbeResult
    {
        $output = $this->runner->run([
            config('mari.transcode.ffprobe'),
            '-v', 'error',
            '-print_format', 'json',
            '-show_format',
            '-show_streams',
            $input,
        ], timeout: 600);

        $json = json_decode($output, true);

        if (! is_array($json) || empty($json['streams'])) {
            throw new MediaCommandFailed(__('mari.pipeline.probe_no_streams'));
        }

        return ProbeResult::fromFfprobe($json);
    }
}
