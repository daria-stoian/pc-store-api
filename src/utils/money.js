// Sumele de bani se calculează în bani (cenți, număr întreg) ca să nu apară erori de rotunjire (0.1 + 0.2).
const toCents = (amount) => Math.round(Number(amount) * 100);
const fromCents = (cents) => cents / 100;

module.exports = { toCents, fromCents };
