import { For } from 'solid-js';

export function DiffView(props: { diff: string }) {
  const lines = () => props.diff.split(/\r?\n/);
  const cls = (line: string) => {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) return 'diff-line hunk';
    if (line.startsWith('+')) return 'diff-line add';
    if (line.startsWith('-')) return 'diff-line del';
    return 'diff-line';
  };
  return (
    <div class="diff-box">
      <For each={lines()}>{(line) => <div class={cls(line)}>{line || ' '}</div>}</For>
    </div>
  );
}
