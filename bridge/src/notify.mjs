// Cross-platform native OS notification helper (Windows / macOS / Linux). Zero dependencies, non-blocking.
import { execFile } from 'node:child_process';

function clean(s, max = 180) {
  return String(s || '').replace(/[\r\n]+/g, ' ').replace(/[<>&'"]/g, '').trim().slice(0, max);
}

/** Fire-and-forget native OS notification. Never throws, never blocks the control plane. */
export function sendOsNotification(title, body) {
  if (process.env.VEKLOM_NO_NOTIFY === '1' || process.env.NODE_TEST_CONTEXT) return;
  const t = clean(title, 80);
  const b = clean(body, 180);
  try {
    if (process.platform === 'win32') {
      const ps = `[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); $nodes = $xml.GetElementsByTagName('text'); $nodes.Item(0).AppendChild($xml.CreateTextNode('${t}')) | Out-Null; $nodes.Item(1).AppendChild($xml.CreateTextNode('${b}')) | Out-Null; [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Microsoft.Windows.Explorer').Show([Windows.UI.Notifications.ToastNotification]::new($xml))`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 4000 }, () => {});
    } else if (process.platform === 'darwin') {
      execFile('osascript', ['-e', `display notification "${b}" with title "${t}"`], { timeout: 4000 }, () => {});
    } else {
      execFile('notify-send', [t, b], { timeout: 4000 }, () => {});
    }
  } catch {
    // notification is best-effort; never disrupt the control plane
  }
}
