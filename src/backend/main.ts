export function init(app: { win: { setMinSize(width: number, height: number): void } }) {
  app.win.setMinSize(860, 560)
}
