// The real-world facts the policy pages quote. They live here, in one place,
// because a legal page that disagrees with the business is worse than no page.
//
// EVERY value marked TO_FILL must be replaced with Fitness Factory's real
// details before the site is submitted to PayHere. While any remains, the
// policy pages render a visible warning so an unfinished document cannot be
// mistaken for the final one — see InfoPage.jsx.
const TO_FILL = (what) => `[${what}]`;

export const business = {
  // Identity ---------------------------------------------------------------
  tradingName: 'Fitness Factory',
  legalName: 'Fitness Factory',
  // No registration number is published, by the owner's decision. The terms
  // name the operator and its address instead, which is what matters.

  // How customers reach you. PayHere's partner banks check these are real and
  // answered, so a mailbox nobody reads will fail the review.
  email: 'contact.fitnessfactory@gmail.com',
  phone: '+94 77 762 9629',
  address: '1A Galle Face Center Road, One Galle Face, Colombo 00200',
  hours: '10.00am to 10.00pm, every day (Sri Lanka time)',

  // Policy windows ---------------------------------------------------------
  // These are promises to the customer and a bank can hold you to them, so
  // none of them is guessed here. Fill in what Fitness Factory actually does.
  returnWindow: '7 days',
  faultReportWindow: '3 days',
  refundProcessing: '14 days',
  refundToCard: 'up to 21 days',
  // 18 is the age of majority in Sri Lanka, not an assumption about the shop.
  minimumAge: 18,

  // Delivery ---------------------------------------------------------------
  deliveryColombo: '24 hours',
  deliveryIsland: '3 to 7 working days',
  // Delivery is free on every order, so there is no threshold to state and the
  // Delivery page says so outright rather than naming a figure.
  deliveryFree: true,

  // Payments ---------------------------------------------------------------
  paymentProcessor: 'PayHere',
  paymentMethods: 'Visa, Mastercard and Koko',
  currency: 'Sri Lankan Rupees (LKR)',
  governingLaw: 'Sri Lanka',

  lastUpdated: '17 December 2026',
};

// True while any detail above is still a placeholder.
export const hasPlaceholders = Object.values(business)
  .some((value) => typeof value === 'string' && value.startsWith('[') && value.endsWith(']'));
