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
  registrationNo: TO_FILL('company registration number'),

  // How customers reach you. PayHere's partner banks check these are real and
  // answered, so a mailbox nobody reads will fail the review.
  email: 'contact.fitnessfactory@gmail.com',
  phone: '+94 77 762 9629',
  address: '1A Galle Face Center Road, One Galle Face, Colombo 00200',
  hours: '10.00am to 10.00pm, every day (Sri Lanka time)',

  // Policy windows ---------------------------------------------------------
  // These are promises to the customer and a bank can hold you to them, so
  // none of them is guessed here. Fill in what Fitness Factory actually does.
  returnWindow: TO_FILL('return window, e.g. 7 days'),
  faultReportWindow: TO_FILL('time to report a faulty item, e.g. 48 hours'),
  refundProcessing: TO_FILL('time to process a refund, e.g. 5 business days'),
  refundToCard: TO_FILL('time for a refund to reach the card, e.g. 7 to 14 business days'),
  // 18 is the age of majority in Sri Lanka, not an assumption about the shop.
  minimumAge: 18,

  // Delivery ---------------------------------------------------------------
  deliveryColombo: TO_FILL('delivery time in Colombo'),
  deliveryIsland: TO_FILL('delivery time elsewhere in Sri Lanka'),
  deliveryFee: TO_FILL('delivery charge'),
  freeDeliveryOver: TO_FILL('free delivery threshold'),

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
