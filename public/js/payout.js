import { auth, onAuthStateChanged, apiRequest } from './firebase.js';
import { friendly } from './errors.js';
import { getPredictedBanks as getLocalPredictionFallback } from './nuban-prediction.js';

const $ = s => document.querySelector(s);
const el = (tag, text) => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};

const input = $('#account-number');
const status = $('#payout-status');
const matches = $('#payout-matches');
const confirmButton = $('#payout-confirm');

let bankOptions = [];
let blockrollPredictorPromise;
let candidates = [];
let verified = null;
let latest = 0;
let selectedBankCode = '';

const verifyButton = el('button', 'Verify account');
verifyButton.type = 'button';
verifyButton.className = 'button button-primary hidden';
verifyButton.id = 'payout-verify';
confirmButton.before(verifyButton);

// Manual choice, for accounts the prediction misses (OPay and PalmPay numbers are often phone numbers).
const pickButton = el('button', 'Bank not listed? Choose it');
pickButton.type = 'button';
pickButton.className = 'link-button hidden';
const bankSelect = document.createElement('select');
bankSelect.className = 'field hidden';
bankSelect.setAttribute('aria-label', 'Bank');
// The status line sits beside the buttons so errors are visible where the organiser tapped.
verifyButton.before(pickButton, bankSelect, status);

pickButton.addEventListener('click', () => {
  if (!bankSelect.options.length) {
    bankSelect.add(new Option('Select bank', ''));
    [...bankOptions].sort((a, b) => a.name.localeCompare(b.name))
      .forEach(bank => bankSelect.add(new Option(bank.name, bank.code)));
  }
  bankSelect.classList.remove('hidden');
});

bankSelect.addEventListener('change', () => {
  selectedBankCode = bankSelect.value;
  verified = null;
  matches.querySelectorAll('input').forEach(radio => { radio.checked = false; });
  confirmButton.classList.add('hidden');
  verifyButton.classList.toggle('hidden', !selectedBankCode);
  status.textContent = selectedBankCode ? 'Now tap Verify account.' : '';
});

function showSaved(payout) {
  const box = $('#payout-saved');
  box.replaceChildren(
    el('strong', payout.accountName),
    el('span', payout.bankName),
    el('span', payout.accountNumber)
  );
  box.classList.remove('hidden');
}

function reset() {
  candidates = [];
  verified = null;
  selectedBankCode = '';
  matches.replaceChildren();
  verifyButton.classList.add('hidden');
  confirmButton.classList.add('hidden');
  pickButton.classList.add('hidden');
  bankSelect.classList.add('hidden');
  bankSelect.value = '';
}

function showCandidates(rows) {
  candidates = rows;
  matches.replaceChildren();

  if (!rows.length) {
    status.textContent = 'We couldn’t match this account number to a supported bank. Check the number, or choose your bank below.';
    return;
  }

  const heading = el('p', 'Possible banks — choose the one that holds this account:');
  heading.className = 'muted';
  matches.append(heading);

  rows.forEach((bank, index) => {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    const text = document.createElement('span');

    label.className = 'payout-match';
    radio.type = 'radio';
    radio.name = 'match';
    radio.value = String(bank.code);

    if (index === 0) {
      radio.checked = true;
      selectedBankCode = String(bank.code);
    }

    text.append(
      el('strong', bank.name),
      el('small', `Bank code · ${bank.code}`)
    );
    label.append(radio, text);
    matches.append(label);

    radio.addEventListener('change', () => {
      selectedBankCode = radio.value;
      bankSelect.value = '';
      verified = null;
      confirmButton.classList.add('hidden');
      verifyButton.classList.remove('hidden');
      matches.querySelectorAll('.payout-match').forEach(item =>
        item.classList.toggle('selected', item === label)
      );
    });
  });

  verifyButton.classList.remove('hidden');
  status.textContent = `${rows.length} possible ${rows.length === 1 ? 'bank' : 'banks'} found. Select the correct bank, then verify your account.`;
}

async function lookupLocally() {
  const mine = ++latest;
  reset();

  if (input.value.length !== 10) return;
  pickButton.classList.remove('hidden');

  status.textContent = 'Predicting the bank from your account number…';

  try {
    // Load Blockroll's actual published package in the browser. If the CDN is
    // unavailable, use the bundled browser adapter of the same v1.2.0 logic.
    if (!blockrollPredictorPromise) {
      blockrollPredictorPromise = import('https://esm.sh/nuban-prediction@1.2.0')
        .then(module => module.default || module.getPredictedBanks)
        .catch(() => null);
    }

    const blockrollPredictor = await blockrollPredictorPromise;
    const predicted = blockrollPredictor
      ? blockrollPredictor(input.value)
      : getLocalPredictionFallback(input.value, { banks: bankOptions });

    // Only offer banks that Paystack can resolve and use for subaccounts.
    const supportedCodes = new Set(bankOptions.map(bank => String(bank.code)));
    const supportedPredictions = (predicted || []).filter(bank =>
      supportedCodes.has(String(bank.code))
    );

    if (mine !== latest) return;
    showCandidates(supportedPredictions);
  } catch (error) {
    if (mine === latest) status.textContent = friendly(error, 'We couldn’t check that account number.');
  }
}

verifyButton.addEventListener('click', async () => {
  if (!selectedBankCode) {
    status.textContent = 'Choose your bank first.';
    return;
  }

  verifyButton.disabled = true;
  status.textContent = 'Paystack is verifying the account name…';

  try {
    verified = await apiRequest('bank-verify', {
      accountNumber: input.value,
      bankCode: selectedBankCode
    });

    status.textContent = `Paystack found: ${verified.accountName}. Confirm that these are your details.`;
    confirmButton.classList.remove('hidden');
    verifyButton.classList.add('hidden');

    matches.querySelectorAll('.payout-match').forEach(node => {
      node.classList.toggle(
        'selected',
        node.querySelector('input')?.value === selectedBankCode
      );
    });
  } catch (error) {
    verified = null;
    status.textContent = friendly(error, 'Paystack couldn’t verify this account. Check the bank and number.');
    confirmButton.classList.add('hidden');
  } finally {
    verifyButton.disabled = false;
  }
});

input.addEventListener('input', () => {
  input.value = input.value.replace(/\D/g, '').slice(0, 10);

  if (input.value.length === 10) {
    lookupLocally();
  } else {
    latest++;
    reset();
    status.textContent = 'Enter your 10-digit account number. ticketR will predict the possible banks as soon as you finish.';
  }
});

$('#payout-form').addEventListener('submit', async event => {
  event.preventDefault();

  if (!verified || !selectedBankCode) {
    status.textContent = 'Verify your account with Paystack first.';
    return;
  }

  confirmButton.disabled = true;

  try {
    const saved = await apiRequest('bank-save', {
      accountNumber: input.value,
      bankCode: selectedBankCode
    });

    showSaved(saved);
    input.value = '';
    reset();
    status.textContent = 'Bank account saved and connected to your organiser payouts.';

    if (new URLSearchParams(location.search).has('onboarding')) {
      setTimeout(() => location.replace('dashboard.html'), 900);
    }
  } catch (error) {
    status.textContent = friendly(error, 'We couldn’t save this bank account.');
  } finally {
    confirmButton.disabled = false;
  }
});

let started = false;

onAuthStateChanged(auth, async user => {
  if (started || !user) return;
  started = true;

  const profile = await apiRequest('profile').catch(() => null);
  if (profile?.role !== 'organizer') {
    location.replace('dashboard.html');
    return;
  }

  if (profile.payout) showSaved(profile.payout);

  $('#payout').classList.remove('hidden');
  if (new URLSearchParams(location.search).has('onboarding')) {
    $('#payout-onboarding-note')?.classList.remove('hidden');
  }

  status.textContent = 'Loading supported banks…';

  try {
    const response = await apiRequest('bank-list');
    bankOptions = (response || [])
      .filter(bank => bank?.code && bank?.name)
      .map(bank => ({ name: String(bank.name), code: String(bank.code) }));

    if (!bankOptions.length) throw new Error('No supported banks were returned by Paystack.');

    status.textContent = 'Enter your 10-digit account number. ticketR will predict the possible banks as you type.';
  } catch (error) {
    status.textContent = friendly(error, 'We couldn’t load the supported banks. Please refresh and try again.');
    input.disabled = true;
  }
});
