// The sample handoff on the home page. Fixed text, no account, no network.
const buttons = document.querySelectorAll('[data-view]');
for (const button of buttons) {
  button.addEventListener('click', () => {
    for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
    for (const pane of document.querySelectorAll('[data-pane]')) pane.hidden = pane.dataset.pane !== button.dataset.view;
  });
}
const reveal = document.getElementById('reveal');
reveal.addEventListener('click', () => {
  const decision = document.getElementById('decision');
  decision.hidden = !decision.hidden;
  reveal.setAttribute('aria-expanded', String(!decision.hidden));
});
