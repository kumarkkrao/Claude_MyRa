/**
 * The site's words, in one place (English first; other languages are added the same way as the
 * app's). The answers are written so a person, a search engine or an AI tool can quote one alone.
 */
export const SITE_NAME = 'MERA';
export const TAGLINE = 'Recall alerts and expiry reminders for the things you own';
export const DESCRIPTION =
  'MERA keeps a list of the things you own, from food and medicine to baby gear, appliances and cars, and alerts you when one is recalled or about to expire. Product reviews on MERA come only from people who own the product.';

export const HOW_IT_WORKS = [
  {
    title: 'Add what you own',
    text: 'Scan a barcode, take a photo of the label or a receipt, paste an order email, or type it in.',
  },
  {
    title: 'MERA checks recalls for you',
    text: 'MERA compares your things with official recall notices from US agencies (FDA, USDA, CPSC and NHTSA) and with recalls manufacturers send to MERA, and alerts you when one matches.',
  },
  {
    title: 'Use things before they expire',
    text: 'MERA reminds you before food, medicine and other dated things run out, on the days you choose.',
  },
];

export const FAQ: { q: string; a: string }[] = [
  {
    q: 'What is MERA?',
    a: 'MERA is a phone app that keeps a list of the things you own and tells you when one of them is recalled or about to expire. It also has product reviews written by people who own the product.',
  },
  {
    q: 'How do I find out if something I own has been recalled?',
    a: 'Add it to MERA. MERA checks it against official recall notices from US agencies (FDA, USDA, CPSC and NHTSA) and recalls sent by manufacturers, now and whenever a new recall is published, and alerts you if it matches. Adding the lot number or serial number tells you whether your exact item is affected.',
  },
  {
    q: 'How do I add things to MERA?',
    a: 'Scan the barcode, take a photo of the label or of a shop receipt, paste an order confirmation email, or type the brand and name. For cars, the VIN is enough.',
  },
  {
    q: 'Who writes the product reviews on MERA?',
    a: 'Only people who have the product in their MERA list can review it, one review each. Rude language and explicit photos are blocked, and other users can report a review for MERA to check.',
  },
  {
    q: 'Is what I own kept private?',
    a: 'Yes. Your list is private to your household. Public pages show only products, their ratings and their reviews; a reviewer is shown by first name and last initial.',
  },
  {
    q: 'Which countries does MERA cover?',
    a: 'MERA starts in the United States, with US recall sources. More countries will follow.',
  },
];

export const CTA_TITLE = 'Own this product?';
export const CTA_TEXT =
  'Add it to MERA to get an alert if it is ever recalled, and a reminder before it expires. Sign in to see its recall checks.';
export const APP_COMING = 'Works in your browser now; the iPhone and Android apps are coming soon.';

/** Credit lines for product data from outside databases (their licences ask for one). */
export const DATA_CREDITS: Record<string, { text: string; url: string }> = {
  openfoodfacts: {
    text: 'Product details from Open Food Facts (ODbL)',
    url: 'https://world.openfoodfacts.org',
  },
  openbeautyfacts: {
    text: 'Product details from Open Beauty Facts (ODbL)',
    url: 'https://world.openbeautyfacts.org',
  },
  openpetfoodfacts: {
    text: 'Product details from Open Pet Food Facts (ODbL)',
    url: 'https://world.openpetfoodfacts.org',
  },
  openproductsfacts: {
    text: 'Product details from Open Products Facts (ODbL)',
    url: 'https://world.openproductsfacts.org',
  },
};
