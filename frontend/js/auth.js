/* Login, sign-up, email verification and password reset. index.html shows one of them. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const page = document.body.dataset.page, signUp = page === 'join' || page === 'create';
  const typed = (id) => $(id)?.value.trim() || '';

  // Links from emails: take the one-time token out of the address bar before anything else.
  const link = new URLSearchParams(page === 'reset' ? location.hash.slice(1) : signUp ? location.search : '');
  const uid = link.get('uid'), token = link.get('token'), fromEmail = !!(uid || token);
  if (fromEmail) history.replaceState(null, '', location.pathname);
  const newPassword = page === 'reset' && !!(uid && token);

  async function post(path, body) {
    const response = await fetch(`/api/auth/${path}/`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const data = await response.json().catch(() => ({}));
    if (response.ok) return data;
    throw new Error((data.error || 'That did not work. Please try again.').replace(/\b(email|password|name|team_name|team_code|token|uid): /g, ''));
  }
  const explain = (error) => error instanceof TypeError ? 'Could not reach WizDesk. Check your connection and try again.' : error.message;

  function done(title, text, loginLink = true) {
    $('form').hidden = true;
    $('done-title').textContent = title;
    $('done-text').textContent = text;
    $('done-link').hidden = !loginLink;
    $('done-box').hidden = false;
    if ($('foot')) $('foot').hidden = true;
    $('done-title').focus();
  }

  /* The object on the desk follows what is typed. */
  const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase();
  function paint() {
    if (page === 'join') {
      const code = typed('code').toUpperCase();
      $('pass-name').textContent = typed('name') || 'Your name';
      $('pass-initials').textContent = initials(typed('name')) || '?';
      $('pass-code').textContent = code.padEnd(8, '-').slice(0, 12);
    } else if (page === 'create') {
      $('plate-team').textContent = typed('team') || 'Your team name';
      $('plate-leader').textContent = `Led by ${typed('name') || 'you'}`;
      $('plate-initials').textContent = initials(typed('name')) || 'You';
    } else if (newPassword) {
      const length = $('password').value.length;
      [...$('dots').children].forEach((dot, i) => dot.classList.toggle('full', i < length));
      $('lock-text').textContent = length >= 8 ? 'Long enough' : `${8 - length} more to go`;
    } else if (page === 'reset') {
      $('letter-to').textContent = `For ${typed('email') || 'you@example.com'}`;
    }
  }

  function problem() {
    if (page === 'join' && !typed('code')) return ['code', 'Enter the team code.'];
    if (page === 'create' && !typed('team')) return ['team', 'Enter a team name.'];
    if (signUp && !typed('name')) return ['name', 'Enter your full name.'];
    if (signUp && !/^\p{L}[\p{L}\p{M}\s'.-]*$/u.test(typed('name'))) return ['name', 'Use only letters, spaces, apostrophes, hyphens and periods in your name.'];
    if (!newPassword && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed('email'))) return ['email', 'Enter a valid email address.'];
    if (page === 'login' && !$('password').value) return ['password', 'Enter your password.'];
    if ((signUp || newPassword) && $('password').value.length < 8) return ['password', 'Use at least 8 characters for your password.'];
    return null;
  }

  async function send() {
    const email = typed('email'), password = $('password').value;
    if (page === 'login') {
      WizDeskAPI.enter((await post('login', {email, password})).user);
    } else if (signUp) {
      const team = page === 'create' ? {teamName: typed('team')} : {teamCode: typed('code').toUpperCase()};
      const result = await post(page === 'create' ? 'send-verification' : 'send-member-verification', {name: typed('name'), email, password, ...team});
      if (page === 'join') $('pass-state').textContent = 'Waiting';
      if (!result.verificationSkipped) {
        $('resend-email').value = email;
        $('resend').hidden = false;
        done('Check your email', `If this address can be used, a link to confirm it is on its way. Open it to finish signing up.${page === 'join' ? ' If you confirmed this address before, just wait for your team leader.' : ''}`, false);
      } else if (page === 'create') done('Request received', 'If your account was created, log in with the password you entered. Your team code is on the People screen.');
      else done('Request received', 'If your account was created, your team leader must approve you before you can log in.');
    } else if (newPassword) {
      await post('password-reset/confirm', {uid, token, password});
      done('Password changed', 'Log in with your new password.');
    } else {
      await post('password-reset/request', {email});
      done('Check your email', 'If there is an account for that address, a reset link is on its way. It works for one hour.');
    }
  }

  $('form').addEventListener('input', () => {$('error').textContent = ''; paint();});
  $('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if ($('send').disabled) return;
    const wrong = problem();
    $('error').textContent = wrong ? wrong[1] : '';
    if (wrong) return $(wrong[0]).focus();
    $('send').disabled = true;
    try {await send();}
    catch (error) {$('error').textContent = explain(error);}
    finally {$('send').disabled = false;}
  });
  $('peek').addEventListener('click', () => {
    const show = $('password').type === 'password';
    $('password').type = show ? 'text' : 'password';
    $('peek').textContent = show ? 'Hide' : 'Show';
    $('peek').setAttribute('aria-pressed', String(show));
  });

  if (newPassword) {
    $('line').textContent = 'A new lock for your desk';
    $('form-title').textContent = 'Choose a new password';
    $('send').textContent = 'Save password';
    $('scene-ask').hidden = $('email-row').hidden = $('form-note').hidden = true;
    $('scene-new').hidden = $('password-row').hidden = false;
  } else if (page === 'reset' && fromEmail) {
    $('error').textContent = 'That link is not complete. Ask for a new one here.';
  }
  paint(); // The browser may have filled fields in already.

  if ($('demo')) {
    // A link copied from a demo opens that same team, so both roles can be seen side by side.
    const team = new URLSearchParams(location.hash.slice(1)).get('demo');
    if (team) $('demo-title').textContent = 'Open the shared demo';
    const buttons = $('demo').querySelectorAll('button');
    $('demo').addEventListener('click', async (event) => {
      const role = event.target.closest('button')?.dataset.role;
      if (!role) return;
      $('demo-error').textContent = '';
      buttons.forEach((button) => {button.disabled = true;});
      try {WizDeskAPI.enter((await post('demo', {role, ...(team && {team})})).user);}
      catch (error) {$('demo-error').textContent = explain(error);}
      finally {buttons.forEach((button) => {button.disabled = false;});}
    });
  }

  if (!signUp) return;
  $('resend-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.target.querySelector('button'), email = typed('resend-email');
    if (!email) {$('resend-text').textContent = 'Enter your email address first.'; return;}
    button.disabled = true;
    try {$('resend-text').textContent = (await post('resend-verification', {email})).message;}
    catch (error) {$('resend-text').textContent = explain(error);}
    finally {button.disabled = false;}
  });
  if (fromEmail) {
    done('Checking your link', 'One moment…', false);
    post(page === 'create' ? 'verify-email' : 'verify-member-email', {uid, token}).then(
      (data) => page === 'create' ? done('Email confirmed', `Your team code is ${data.teamCode}. You can now log in.`)
        : done('Email confirmed', 'Your team leader must approve you before you can log in.'),
      (error) => {
        done('That link did not work', explain(error), false);
        $('resend').hidden = false;
        $('resend').open = true;
      });
  } else {
    fetch('/api/auth/config/').then((response) => response.json()).then((config) => {$('resend').hidden = config.verificationRequired === false;}).catch(() => {});
  }
})();
