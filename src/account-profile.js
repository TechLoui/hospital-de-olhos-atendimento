import { avatar } from './ui.js';

export const accountThemes = ['system', 'light', 'dark'];

export function accountAvatar(name, size = 36, photo) {
  if (photo) return avatar(name, size, photo);
  const side = Number(size) || 36;
  return `<span class="avatar account-brand-avatar" style="--avatar-size:${side}px" aria-hidden="true"><img src="/api/profile/default-photo" alt="" width="${side}" height="${side}"></span>`;
}
