
(() => {
  const $ = (id) => document.getElementById(id);
  const history = [];
  function hideLoader() {
    const loader = $('auraLoadingScreen');
    if (!loader) return;
    loader.classList.add('is-hidden');
    window.setTimeout(() => loader.remove(), 550);
  }
  document.addEventListener("DOMContentLoaded", hideLoader);

  const panel = $('auraChatPanel');
  const launcher = $('auraChatLauncher');
  const messages = $('auraChatMessages');
  const form = $('auraChatForm');
  const input = $('auraChatInput');
  const send = $('auraChatSend');
  if (!panel || !launcher || !messages || !form) return;

  function openChat() { panel.hidden = false; launcher.setAttribute('aria-expanded','true'); input.focus(); }
  function closeChat() { panel.hidden = true; launcher.setAttribute('aria-expanded','false'); launcher.focus(); }
  launcher.addEventListener('click', () => panel.hidden ? openChat() : closeChat());
  $('auraChatClose')?.addEventListener('click', closeChat);

  function addMessage(text, who) {
    const row = document.createElement('div');
    row.className = `aura-chat-message ${who}`;
    if (who === 'bot') {
      const avatar = document.createElement('span');
      avatar.className = 'chat-message-avatar'; avatar.textContent = 'A';
      row.appendChild(avatar);
    }
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.textContent = text;
    row.appendChild(bubble);
    messages.appendChild(row);
    messages.scrollTop = messages.scrollHeight;
    return row;
  }
  function typingIndicator() {
    const row = document.createElement('div');
    row.className = 'aura-chat-message bot';
    row.innerHTML = '<span class="chat-message-avatar">A</span><div class="chat-bubble"><span class="chat-typing" aria-label="AuraFit is thinking"><i></i><i></i><i></i></span></div>';
    messages.appendChild(row); messages.scrollTop = messages.scrollHeight;
    return row;
  }
  async function ask(text) {
    const question = String(text || '').trim();
    if (!question || send.disabled) return;
    addMessage(question, 'user');
    input.value = ''; send.disabled = true;
    const typing = typingIndicator();
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({message:question, history:history.slice(-8)})
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'I could not reach the helper just now.');
      typing.remove();
      addMessage(data.reply || 'Could you tell me a little more?', 'bot');
      history.push({role:'user',text:question},{role:'assistant',text:data.reply || ''});
    } catch (error) {
      typing.remove();
      addMessage('Sorry, I had trouble connecting. Please try again in a moment. ' + (error.message || ''), 'bot');
    } finally {
      send.disabled = false; input.focus();
    }
  }
  form.addEventListener('submit', (event) => { event.preventDefault(); ask(input.value); });
  document.querySelectorAll('[data-chat-suggestion]').forEach(button => {
    button.addEventListener('click', () => ask(button.getAttribute('data-chat-suggestion')));
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) closeChat();
  });
})();
