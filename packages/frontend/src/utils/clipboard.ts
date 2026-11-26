/**
 * Универсальное надежное копирование в буфер обмена для CraftSphere
 * Работает в Electron IPC, браузере (navigator.clipboard) и через fallback execCommand.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  // 1. Попытка через Electron IPC (наивысший приоритет, никогда не требует фокуса)
  try {
    const electronApi = (window as any).craftSphere;
    if (electronApi?.copyToClipboard) {
      const ok = await electronApi.copyToClipboard(text);
      if (ok) return true;
    }
  } catch {}

  // 2. Попытка через стандартный Clipboard API
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}

  // 3. Надежный фоллбек через временный DOM textarea
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const success = document.execCommand('copy');
    document.body.removeChild(textarea);
    return success;
  } catch {
    return false;
  }
}
