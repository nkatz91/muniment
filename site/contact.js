// Accept only public topic names. Never forward arbitrary URL text to a provider.
const topics = new Map([
  ['feedback', ['Quittary feedback', 'New here? How was your first experience? If you came back, what brought you back?']],
  ['accessibility', ['Accessibility', 'Which page or task got in your way? Let us know how you would prefer to receive help.']],
  ['mcp-worked', ['Quittary MCP v0.3.0 handoff worked', 'What did your new assistant pick up without the old chat? Please leave out paths, project details and transcripts.']],
  ['mcp-help', ['Quittary MCP v0.3.0 handoff help', 'Where did you get stuck connecting your assistant? Please leave out paths, project details and transcripts.']],
]);
const selected = topics.get(new URLSearchParams(location.search).get('topic'));
if (selected) {
  const [subject, prompt] = selected;
  document.getElementById('invitation').textContent = prompt;
  for (const [id, field] of [['gmail', 'su'], ['outlook', 'subject'], ['mail-app', 'subject']]) {
    const link = document.getElementById(id);
    link.href += (link.search ? '&' : '?') + field + '=' + encodeURIComponent(subject);
  }
}

const button = document.getElementById('copy-address');
const address = document.getElementById('address');
const result = document.getElementById('copy-result');
button.hidden = false;
button.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(address.textContent);
    result.textContent = 'Address copied.';
  } catch {
    address.focus();
    getSelection().selectAllChildren(address);
    result.textContent = 'Address selected. Use the Copy command on your device.';
  }
});
