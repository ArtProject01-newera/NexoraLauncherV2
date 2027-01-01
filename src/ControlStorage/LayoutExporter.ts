import type { ControlLayout } from '../types/controls';
import { serializeLayout } from './LayoutSerializer';

export function exportLayoutToFile(layout: ControlLayout): void {
  const json = serializeLayout(layout);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const safeName = layout.layoutName
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-|-$/g, '') || 'custom';
  const a = document.createElement('a');
  a.href = url;
  a.download = `nexora-control-${safeName}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function copyLayoutJsonToClipboard(layout: ControlLayout): Promise<boolean> {
  const json = serializeLayout(layout);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(json);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}
