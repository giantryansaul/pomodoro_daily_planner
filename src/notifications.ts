/** Asks for permission unless the user has already answered. Call it from a click: browsers ignore or block it otherwise. */
export function askToNotify(): void {
  if (!("Notification" in window) || Notification.permission !== "default") return;
  void Notification.requestPermission();
}

/** Shows a browser notification if the user allowed them. Two with the same `tag` show as one, even from two tabs. */
export function showNotification(title: string, body: string, tag: string): void {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const notification = new Notification(title, { body, tag });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // Chrome on Android has Notification but only lets a service worker show one. The timer carries on without it.
  }
}
