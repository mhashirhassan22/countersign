import { describe, expect, it } from 'vitest';
import { runSeat } from '../../src/seats/runner.js';

async function readStream(events: unknown[]) {
  const output = events.map((event) => JSON.stringify(event)).join('\n');
  return runSeat(
    {
      vendor: 'anthropic',
      command: [
        process.execPath,
        '-e',
        'process.stdout.write(process.argv[1])',
        '--',
        output,
        '--output-format',
        'stream-json',
      ],
      prompt_via: 'stdin',
      efforts: ['low'],
      cap_patterns: [],
      timeout_seconds: 10,
      mcp_args: [],
    },
    { worktree: process.cwd(), effort: 'low', prompt: '' },
  );
}

const terminal = (result: string) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result,
  usage: { input_tokens: 22, output_tokens: 6 },
});

describe('Claude stream-json output', () => {
  it.each(['Changed the file.\nRESULT: done', 'RESULT: blocked missing fixture'])(
    'reads the terminal reply %s and preserves the transcript and usage',
    async (reply) => {
      const result = await readStream([
        { type: 'assistant', message: { content: [{ type: 'text', text: 'RESULT: done' }] } },
        terminal(reply),
      ]);
      expect(result).toMatchObject({
        exitCode: 0,
        completionText: reply,
        tokensIn: 22,
        tokensOut: 6,
      });
      expect(result.output).toContain('"type":"assistant"');
    },
  );

  it('ignores intermediate markers in an incomplete stream', async () => {
    const result = await readStream([{ type: 'user', message: { content: 'RESULT: done' } }]);
    expect(result.completionText).toBe('');
  });

  it('does not reuse an earlier success when the final result is an error', async () => {
    const result = await readStream([
      terminal('RESULT: done'),
      { ...terminal('RESULT: done'), is_error: true },
    ]);
    expect(result.completionText).toBe('');
  });
});
