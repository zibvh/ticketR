/*
 * Browser adapter for nuban-prediction v1.2.0
 * Upstream: https://github.com/Blockroll-Tech/nuban-bank-prediction
 * npm: https://www.npmjs.com/package/nuban-prediction
 * Copyright (c) Blockroll contributors — ISC License.
 *
 * The upstream package is CommonJS. This browser adapter preserves its
 * NUBAN check-digit algorithm, Moniepoint ordering and popular-bank ordering.
 * The `banks` option is populated with Paystack-supported banks by ticketR.
 */

const POPULAR_BANKS = [
  "OPAY",
  "MONIEPOINT MICROFINANCE BANK",
  "PAGA",
  "KUDA MICROFINANCE BANK",
  "PALMPAY",
  "UNITED BANK FOR AFRICA",
  "ECOBANK",
  "CARBON",
  "PROVIDUS BANK",
  "UNION BANK OF NIGERIA",
  "POLARIS BANK",
  "STERLING BANK",
  "TITAN-PAYSTACK",
  "9 PAYMENT SERVICE BANK",
  "ZENITH BANK",
  "FIRST BANK OF NIGERIA",
  "FAIRMONEY",
  "ACCESS BANK",
  "GTBANK PLC",
  "WEMA BANK",
  "SMARTCASH PAYMENT SERVICE BANK",
  "TITAN TRUST BANK",
  "UNITY BANK",
  "FIDELITY BANK",
  "FIRST CITY MONUMENT BANK"
];

const MONIEPOINT_PREFIXES = [
  "56", "54", "81", "50", "53", "55", "82",
  "63", "58", "57", "59", "65", "90"
];

const firstWord = name => String(name).trim().split(/\s+/)[0].toLowerCase();

function generateCheckDigit(serialNumber, bankCode) {
  const cleanedBankCode = String(bankCode).replace(/\D/g, "");
  let paddedBankCode = cleanedBankCode;

  if (paddedBankCode.length === 3) paddedBankCode = "000" + paddedBankCode;
  else if (paddedBankCode.length === 5) paddedBankCode = "9" + paddedBankCode;

  if (paddedBankCode.length !== 6) return -1;

  const cipher = paddedBankCode + serialNumber;
  const seed = "373373373373373";
  let sum = 0;

  cipher.split("").forEach((item, index) => {
    sum += Number(item) * Number(seed[index]);
  });

  sum %= 10;
  const checkDigit = 10 - sum;
  return checkDigit === 10 ? 0 : checkDigit;
}

function isBankAccountValid(accountNumber, bankCode) {
  if (!accountNumber || accountNumber.length !== 10) return false;
  const serialNumber = accountNumber.substring(0, 9);
  return generateCheckDigit(serialNumber, bankCode) === Number.parseInt(accountNumber[9], 10);
}

function isPhoneNumberLike(input) {
  // Matches the phone-number guard used by the upstream package.
  const number = `0${input}`;
  const pattern = /^([0]{1})([7-9]{1})([0|1]{1})([\d]{1})([\d]{7,8})$/g;
  return pattern.test(number.replace(/\s+/g, ""));
}

export function getPredictedBanks(input, options = {}) {
  if (input === null || input === undefined || input === "") {
    throw new Error("Input (NUBAN or phone number) is required.");
  }

  const value = String(input);
  if (!/^\d+$/.test(value)) throw new Error("Input must contain digits only.");

  // ticketR uses this package specifically for 10-digit NUBAN accounts.
  if (value.length !== 10 || isPhoneNumberLike(value)) return [];

  const bankList = Array.isArray(options.banks) ? options.banks : [];
  const matches = bankList.filter(bank => isBankAccountValid(value, String(bank.code)));

  const moniepointIndex = matches.findIndex(bank =>
    String(bank.name).toLowerCase().includes("moniepoint")
  );

  if (moniepointIndex !== -1 && MONIEPOINT_PREFIXES.some(prefix => value.startsWith(prefix))) {
    const [moniepoint] = matches.splice(moniepointIndex, 1);
    matches.unshift(moniepoint);
  }

  const sorted = [];
  POPULAR_BANKS.forEach(name => {
    const target = firstWord(name);
    const index = matches.findIndex(bank => firstWord(bank.name) === target);
    if (index !== -1) sorted.push(matches.splice(index, 1)[0]);
  });

  return sorted.concat(matches);
}
