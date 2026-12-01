<?php

namespace App\Media\Contracts;

use App\Media\ProbeResult;

interface MediaProber
{
    /** @param string $input local path or URL */
    public function probe(string $input): ProbeResult;
}
