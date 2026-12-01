<?php

namespace App\Media;

use App\Media\Exceptions\MediaCommandFailed;
use Symfony\Component\Process\Process;

/**
 * Runs external media tools with an argument array (never a shell string, so
 * nothing user-supplied can be interpreted by a shell).
 */
class ProcessRunner
{
    /**
     * @param  list<string>  $command
     * @param  callable(string): void|null  $onStdoutLine
     */
    public function run(array $command, ?string $cwd = null, int $timeout = 3600, ?callable $onStdoutLine = null): string
    {
        $process = new Process($command, $cwd);
        $process->setTimeout($timeout);
        $process->setIdleTimeout(null);

        $stdout = '';
        $buffer = '';

        $process->run(function (string $type, string $chunk) use (&$stdout, &$buffer, $onStdoutLine): void {
            if ($type !== Process::OUT) {
                return;
            }

            $stdout .= $chunk;

            if ($onStdoutLine) {
                $buffer .= $chunk;
                while (($pos = strpos($buffer, "\n")) !== false) {
                    $onStdoutLine(rtrim(substr($buffer, 0, $pos), "\r"));
                    $buffer = substr($buffer, $pos + 1);
                }
            }
        });

        if (! $process->isSuccessful()) {
            throw MediaCommandFailed::fromProcess($command, (int) $process->getExitCode(), $process->getErrorOutput());
        }

        return $stdout;
    }
}
