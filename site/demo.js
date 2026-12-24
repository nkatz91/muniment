// The sample handoff and copy buttons on the home page. No account, no network.
// Use the reader's calendar day. The static label also works without JavaScript.
const announcement = document.querySelector('[data-shipped]');
if (announcement) {
  const shipped = new Date(announcement.dataset.shipped);
  const update = () => {
    const now = new Date();
    const age = now - shipped;
    announcement.textContent = age >= 0 && now.toDateString() === shipped.toDateString()
      ? 'shipped today!' : age >= 0 && age < 86400000 ? 'just shipped!' : 'is live!';
  };
  update();
  window.addEventListener('pageshow', update);
  document.addEventListener('visibilitychange', update);
  if (Date.now() - shipped < 86400000) {
    const timer = setInterval(() => {
      update();
      if (Date.now() - shipped >= 86400000) clearInterval(timer);
    }, 60000);
  }
}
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
document.getElementById('try-demo').addEventListener('click', (event) => {
  // Following the link would take focus away again, so scroll instead.
  event.preventDefault();
  document.getElementById('demo').scrollIntoView({ block: 'nearest' });
  const traveler = document.querySelector('[data-view="traveler"]');
  traveler.click();
  traveler.focus({ preventScroll: true });
});
for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const command = document.getElementById(button.dataset.copy);
    const status = document.getElementById(`${button.dataset.copy}-status`);
    try {
      await navigator.clipboard.writeText(command.textContent);
      status.textContent = 'Copied.';
    } catch {
      if (command.hidden) command.hidden = false;
      getSelection().selectAllChildren(command);
      status.textContent = 'Could not copy. The text is selected: press Ctrl+C or Cmd+C.';
    }
  });
}
