<?php

namespace App\Media\Exceptions;

use RuntimeException;

class MediaCommandFailed extends RuntimeException
{
    /** @param list<string> $command */
    public static function fromProcess(array $command, int $exitCode, string $stderr): self
    {
        $tool = basename($command[0] ?? 'process');
        $tail = trim(implode("\n", array_slice(preg_split('/\R/', trim($stderr)) ?: [], -12)));

        return new self(sprintf('%s exited with code %d: %s', $tool, $exitCode, $tail ?: '(no output)'));
    }
}
