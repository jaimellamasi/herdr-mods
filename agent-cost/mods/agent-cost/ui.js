// Small pieces the side panel, the compact pane and the dashboard share.

import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

export const dot = (color, size = 6) => div().w(size).h(size).rounded(size / 2).flex_none().bg(color);

/** A thin bar filled to `pct` percent. */
export function bar(pct, color, track, height = 4) {
  const filled = Math.max(0, Math.min(100, pct));
  return div().relative().w_full().h(height).rounded(height / 2).bg(track)
    .child(div().absolute().top(0).left(0).h(height).rounded(height / 2).bg(color).w(`${filled}%`));
}

/** An agent's icon, or null when Herdr doesn't know the program. */
export function programIcon(program, size) {
  if (!program?.icon) return null;
  const icon = program.tint ? svg(program.icon) : image(program.icon);
  return icon.w(size).h(size).flex_none();
}

export function button(id, label, onClick, t) {
  return div().id(id).flex_none().px(8).py(3).rounded(6).bg(t.raised).text_size(10.5).text_color(t.foreground).cursor_pointer()
    .on_click((_e, cx) => onClick(cx))
    .child(label);
}

/** Shown when Claude's limits need its status line wrapped; changes ~/.claude/settings.json only on click. */
export const shareLimitsButton = (view, t) =>
  button("share-limits", "Show Claude's limits", (cx) => view.runner.shareClaudeLimits(cx), t);

/** A row of buttons with the selected one raised, like the dashboard's range picker. */
export function segmented(id, options, selected, onPick, t) {
  return h_flex().p(2).gap(2).rounded(8).bg(t.raised)
    .children(options.map(({ key, label }) => div().id(`${id}-${key}`).px(10).py(3).rounded(6).text_size(12).cursor_pointer()
      .when(key === selected, (el) => el.bg(t.surface).text_color(t.foreground))
      .when(key !== selected, (el) => el.text_color(t.dim))
      .on_click((_e, cx) => {
        onPick(key);
        cx.notify();
      })
      .child(label)));
}
