// The store's published policies. They are written for Fitness Factory — a
// sports-nutrition retailer in Sri Lanka — rather than copied from a generic
// template, because the parts that matter here are the ones a generic template
// gets wrong: sealed consumables cannot be resold, supplements are not
// medicines, and card details never reach this server.
//
// Facts come from business.js so a page can never contradict the business.
import { business as b } from '../business.js';

const p = (text) => ({ type: 'p', text });
const ul = (items) => ({ type: 'ul', items });

export const policies = {
  /* ------------------------------------------------------------- refunds */
  returns: {
    title: 'Refund & Returns Policy',
    lead: 'What you can return, how refunds work, and the limits hygiene puts on both.',
    sections: [
      {
        heading: 'Our commitment',
        body: [p(`Thank you for shopping at ${b.tradingName}. We want you to be satisfied with every order. If something is wrong with what you received, contact us and we will put it right. This policy explains when an item can be returned, how refunds are issued, and the items that cannot be returned for health and safety reasons.`)],
      },
      {
        heading: 'Returns',
        body: [
          p(`You may request a return within ${b.returnWindow} of the date you received your order. To be eligible, the item must be unused and in the same condition in which you received it, with the manufacturer's seal unbroken and in its original packaging, including any outer box, scoop, inserts and labels.`),
          p('Start a return by contacting us with your order number and a short description of the problem. Please do not send an item back before we confirm the return, as we cannot process an unannounced delivery.'),
        ],
      },
      {
        heading: 'Items we cannot accept back',
        body: [
          p('Sports nutrition products are consumables. Once a tub, pouch, bottle or sachet has been opened or its seal broken, it cannot be resold or returned to stock, and we cannot verify how it was stored. For the safety of every customer, the following are non-returnable and non-refundable:'),
          ul([
            'Any supplement, food or drink product whose seal has been broken or packaging opened',
            'Products sold without original packaging, or with packaging that has been damaged or defaced',
            'Items past, or close to, their printed expiry date at the time the return is requested',
            'Products bought as clearance, short-dated or final-sale items, where this was stated at the time of purchase',
            'Gift cards and promotional vouchers',
            'Items that have been used, worn or washed, including accessories and apparel',
          ]),
          p('This does not affect your rights where an item is faulty, damaged in transit, expired on arrival, or not what you ordered. Those cases are covered below.'),
        ],
      },
      {
        heading: 'Damaged, expired or incorrect items',
        body: [
          p(`Please check your order as soon as it arrives. If an item is damaged, leaking, already expired, or is not what you ordered, contact us within ${b.faultReportWindow} of delivery with your order number and clear photographs of the item, its seal, its expiry date and the outer packaging.`),
          p('We will arrange a replacement or a full refund, including the original delivery charge, at your choice and subject to stock. You will not be asked to pay return shipping in these cases.'),
        ],
      },
      {
        heading: 'Exchanges',
        body: [p(`If you would like a different flavour or size, contact us within ${b.returnWindow} of delivery. Exchanges are possible only for unopened items with the seal intact, and depend on the replacement being in stock. Any difference in price is refunded or charged at the time of the exchange.`)],
      },
      {
        heading: 'Refunds',
        body: [
          p(`Once we receive your return and inspect it, we will tell you whether the refund has been approved. Approved refunds are processed within ${b.refundProcessing} and are issued to the original payment method through ${b.paymentProcessor}. We cannot refund to a different card, account or person.`),
          p(`Your bank or card issuer controls how quickly the money appears, which typically takes ${b.refundToCard} after we process it. Refunds for orders paid with Koko are returned through Koko on the same basis.`),
          p('Unless the return is the result of our error, the refund covers the price of the goods and excludes the original delivery charge.'),
        ],
      },
      {
        heading: 'Return shipping',
        body: [p('You are responsible for the cost of returning an item unless the return is due to our error, such as a wrong, damaged or expired item being sent. Please use a trackable service: until the item reaches us, it remains your responsibility, and we cannot refund a return we never receive.')],
      },
      {
        heading: 'Cancellations',
        body: [p('An order can be cancelled for a full refund at any time before it has been dispatched. Once it has left us, the returns process above applies.')],
      },
      {
        heading: 'Contact us',
        body: [p(`Questions about a return or refund? Email ${b.email}, call ${b.phone}, or write to us at ${b.address}. We reply during ${b.hours}.`)],
      },
    ],
  },

  /* ------------------------------------------------------------- privacy */
  privacy: {
    title: 'Privacy Policy',
    lead: 'What we collect, why we need it, and what we never see.',
    sections: [
      {
        heading: 'Our approach',
        body: [p(`${b.tradingName} is committed to protecting the privacy and security of our customers' personal information. This policy explains what we collect when you visit or buy from this website, why we collect it, who we share it with and how you can control it. By using this website you consent to the practices described here.`)],
      },
      {
        heading: 'Information we collect',
        body: [
          p('We collect only what we need to sell and deliver your order:'),
          ul([
            'Contact and delivery details you give us at checkout: your name, email address, telephone number, delivery address and city, and any order note you write',
            'Your order history, including the products, quantities, prices and delivery status of orders placed with your email address',
            'Technical information collected automatically, such as your IP address, browser and device type, and the pages you view, used to keep the site working and secure',
          ]),
        ],
      },
      {
        heading: 'Card details: what we never see',
        body: [
          p(`We do not collect, process or store your card number, expiry date or CVV. When you pay, you are handed to ${b.paymentProcessor}, a licensed payment service provider, and your card details are entered on their secure, PCI-DSS compliant systems. They return only the result of the payment to us.`),
          p('This means that no part of your full card number exists on this website or in our database, and nobody at Fitness Factory can read it.'),
        ],
      },
      {
        heading: 'How we use your information',
        body: [
          ul([
            'To process, fulfil and deliver your orders, and to reserve the correct stock',
            'To contact you about an order, answer your questions and provide customer support',
            'To process returns and refunds under our Refund & Returns Policy',
            'To keep records we are required to keep, including for tax and accounting',
            'To detect and prevent fraud, abuse and unauthorised use of this website',
            'To improve our products, range and website',
          ]),
          p('We send marketing messages only if you have asked us to, and every such message includes a way to stop receiving them.'),
        ],
      },
      {
        heading: 'Who we share it with',
        body: [
          p('We do not sell, rent or trade your personal information. We share it only where it is necessary to complete what you asked us to do:'),
          ul([
            `${b.paymentProcessor}, to process your payment and any refund`,
            'The courier or delivery partner carrying your order, who receives your name, address and phone number so they can deliver it',
            'Service providers who host and operate this website, under agreements requiring them to protect your data and use it only on our instructions',
            'Public authorities, where we are required to disclose information by law or in response to a valid legal request',
          ]),
        ],
      },
      {
        heading: 'How long we keep it',
        body: [p('We keep order and transaction records for as long as we are required to for tax, accounting and warranty purposes. Other personal information is kept only while it is needed for the purposes described above, after which it is deleted or anonymised.')],
      },
      {
        heading: 'Data security',
        body: [p('We use industry-standard measures to protect your information against unauthorised access, alteration, disclosure and destruction, including encrypted connections across the whole site and restricted staff access to order data. No method of transmission or storage is completely secure, so we cannot guarantee absolute security, but we take these obligations seriously.')],
      },
      {
        heading: 'Cookies',
        body: [p('We use cookies and similar technologies to keep your bag and your session working, remember your display preferences, and understand how the site is used so we can improve it. You can block or delete cookies in your browser settings; if you do, parts of the site such as your shopping bag may stop working.')],
      },
      {
        heading: 'Your choices',
        body: [p(`You can ask us what personal information we hold about you, ask us to correct it if it is wrong, ask us to delete it where we are not required to keep it, or withdraw consent to marketing. Email ${b.email} and we will respond as quickly as we can.`)],
      },
      {
        heading: 'Children',
        body: [p(`This website is not intended for children. Our products are sold only to customers aged ${b.minimumAge} or over, and we do not knowingly collect personal information from anyone below that age.`)],
      },
      {
        heading: 'Changes to this policy',
        body: [p('We may update this policy from time to time. Any change is published on this page with a revised last-updated date, and we encourage you to review it periodically.')],
      },
      {
        heading: 'Contact us',
        body: [p(`For any question about this policy or about the information we hold, contact ${b.email} or ${b.phone}, or write to ${b.legalName}, ${b.address}.`)],
      },
    ],
  },

  /* --------------------------------------------------------------- terms */
  terms: {
    title: 'Terms & Conditions',
    lead: 'The terms you agree to when you buy from this website.',
    sections: [
      {
        heading: 'About these terms',
        body: [p(`Welcome to ${b.tradingName}. These Terms and Conditions govern your use of this website and the purchase of products from it. This website is operated by ${b.legalName}, registered in ${b.governingLaw} under company number ${b.registrationNo}, at ${b.address}. By using this website or placing an order, you agree to these terms. Please read them before you buy.`)],
      },
      {
        heading: 'Using this website',
        body: [
          ul([
            `You must be at least ${b.minimumAge} years old to buy from this website.`,
            'You agree to give accurate, current contact and delivery information at checkout, and you are responsible for keeping any account details confidential.',
            'You may not use this website for any unlawful purpose, or attempt to interfere with its operation or security.',
          ]),
        ],
      },
      {
        heading: 'Products, health and suitability',
        body: [
          p('Our products are food supplements and sports nutrition products. They are not medicines, and nothing on this website is medical advice or a claim to diagnose, treat, cure or prevent any disease.'),
          p('Supplements are intended to complement a balanced diet, not replace one. If you are pregnant or breastfeeding, under medical supervision, taking prescribed medication, or have any existing health condition, consult a qualified healthcare professional before use. Always read the label and follow the manufacturer’s directions and stated serving size.'),
          p('Ingredient lists, nutritional information and images are supplied by the manufacturer and may change without notice. Always read the label on the product you receive rather than relying on the website.'),
        ],
      },
      {
        heading: 'Product information and pricing',
        body: [
          p(`We take care to describe and price products accurately, but we do not warrant that every description, image or price is complete or error-free. All prices are shown in ${b.currency} and include applicable taxes unless stated otherwise.`),
          p('Prices may change without notice. Promotional prices and discounts apply for a limited period, may be limited by stock, and may carry their own conditions. Where an item is shown at a reduced price, the crossed-out price is our usual selling price for that item.'),
          p('If we discover a material pricing or description error after you have ordered, we will contact you before dispatch and give you the choice of continuing at the correct price or cancelling for a full refund.'),
        ],
      },
      {
        heading: 'Orders and payment',
        body: [
          p('Placing an order is an offer to buy. A contract is formed only when we accept your order and confirm dispatch. We may refuse or cancel an order, and refund any payment in full, where the product is out of stock, where there has been a pricing or description error, where we cannot deliver to your address, or where we suspect fraud.'),
          p(`Payment is taken at checkout through ${b.paymentProcessor}, which accepts ${b.paymentMethods}. By paying you confirm that you are authorised to use the payment method and you authorise the charge for the full order value, including any delivery charge.`),
          p('We do not store or have access to your full card details. See our Privacy Policy for how payment data is handled.'),
          p('Stock is reserved for you when your order is placed. If payment is not completed, the reservation is released and the items return to general stock.'),
        ],
      },
      {
        heading: 'Delivery',
        body: [
          p(`We deliver across ${b.governingLaw}. Estimated delivery is ${b.deliveryColombo} within Colombo and ${b.deliveryIsland} for other areas, counted from dispatch.`),
          p('Delivery times are estimates and are not guaranteed. They can be affected by stock, courier schedules, weather, public holidays and events outside our control. Risk in the goods passes to you on delivery to the address you gave us.'),
          p('Please make sure the delivery address and phone number are correct. We are not responsible for a failed delivery caused by incorrect details or by nobody being available to receive the order, and a redelivery may be chargeable.'),
        ],
      },
      {
        heading: 'Returns and refunds',
        body: [p(`Returns, exchanges and refunds are governed by our Refund & Returns Policy, which forms part of these terms. It sets out a return window of ${b.returnWindow} for unopened items and explains why opened consumables cannot be returned.`)],
      },
      {
        heading: 'Intellectual property',
        body: [p(`All content on this website, including text, images, logos, product photography and graphics, is protected by intellectual property rights and belongs to ${b.legalName} or its licensors, including the brands whose products we sell. You may not copy, reproduce, distribute or modify any of it without our prior written consent.`)],
      },
      {
        heading: 'Limitation of liability',
        body: [
          p('To the fullest extent permitted by law, we are not liable for any indirect, incidental, special or consequential loss arising from your use of this website or of the products sold through it. Nothing in these terms excludes or limits liability that cannot lawfully be excluded, including for death or personal injury caused by our negligence, or for fraud.'),
          p('Where we are liable, our total liability is limited to the amount you paid for the order concerned.'),
        ],
      },
      {
        heading: 'Changes to these terms',
        body: [p('We may update these terms at any time by publishing a revised version on this page. The terms that apply to your order are the ones published when you placed it.')],
      },
      {
        heading: 'Governing law',
        body: [p(`These terms are governed by the laws of ${b.governingLaw}, and the courts of ${b.governingLaw} have exclusive jurisdiction over any dispute arising from them.`)],
      },
      {
        heading: 'Contact us',
        body: [p(`${b.legalName}, ${b.address}. Email ${b.email}. Telephone ${b.phone}. ${b.hours}.`)],
      },
    ],
  },

  /* ------------------------------------------------------------ delivery */
  delivery: {
    title: 'Delivery',
    lead: 'Islandwide delivery across Sri Lanka.',
    sections: [
      {
        heading: 'Where we deliver',
        body: [p(`We deliver anywhere in ${b.governingLaw}. Orders are dispatched on business days; orders placed on a Sunday or a public holiday are dispatched the next business day.`)],
      },
      {
        heading: 'How long it takes',
        body: [ul([
          `Colombo and suburbs: ${b.deliveryColombo} from dispatch`,
          `Other areas in Sri Lanka: ${b.deliveryIsland} from dispatch`,
        ]), p('These are estimates, not guarantees. Courier schedules, weather and public holidays can extend them.')],
      },
      {
        heading: 'Delivery charges',
        body: [p(`Delivery is charged at ${b.deliveryFee}, shown at checkout before you pay. Orders over ${b.freeDeliveryOver} are delivered free.`)],
      },
      {
        heading: 'Tracking your order',
        body: [p(`We confirm your order by email as soon as it is placed, and contact you when it is dispatched. You can see your orders at any time on the account page using the email address you ordered with. For help, contact ${b.email} or ${b.phone}.`)],
      },
      {
        heading: 'When it arrives',
        body: [p(`Please check your order on delivery. If anything is damaged, expired or incorrect, tell us within ${b.faultReportWindow} and we will replace it or refund you in full. See our Refund & Returns Policy.`)],
      },
    ],
  },

  /* ------------------------------------------------------------- contact */
  contact: {
    title: 'Contact us',
    lead: 'Product advice, order help and anything else.',
    sections: [
      {
        heading: 'Get in touch',
        body: [ul([
          `Email: ${b.email}`,
          `Telephone: ${b.phone}`,
          `Address: ${b.address}`,
          `Hours: ${b.hours}`,
        ])],
      },
      {
        heading: 'Order help',
        body: [p('Please have your order number ready — it starts with FF — so we can find your order quickly. You can also see your past orders on the account page using the email address you ordered with.')],
      },
      {
        heading: 'Product advice',
        body: [p('Happy to help you choose between products, flavours or serving sizes. We cannot give medical advice: if you have a health condition, are pregnant or breastfeeding, or take prescribed medication, please speak to a qualified healthcare professional before starting any supplement.')],
      },
    ],
  },

  /* ----------------------------------------------------------------- faq */
  faq: {
    title: 'Frequently asked questions',
    lead: 'Clear answers before you order.',
    sections: [
      { heading: 'Are your products genuine?', body: [p('Yes. We stock sealed products sourced through authorised channels. Always check that the seal is intact when your order arrives, and tell us straight away if it is not.')] },
      { heading: 'How do I pay?', body: [p(`We accept ${b.paymentMethods} through ${b.paymentProcessor}. Your card details are entered on ${b.paymentProcessor}'s secure systems and are never seen or stored by us.`)] },
      { heading: 'Is my card information safe?', body: [p(`Yes. Payment happens on ${b.paymentProcessor}'s PCI-DSS compliant platform. This website never receives your full card number, expiry date or CVV.`)] },
      { heading: 'When will my order arrive?', body: [p(`${b.deliveryColombo} within Colombo and ${b.deliveryIsland} elsewhere in Sri Lanka, counted from dispatch. See our Delivery page for details.`)] },
      { heading: 'Can I return a product?', body: [p(`Unopened items with the seal intact can be returned within ${b.returnWindow}. Opened supplements cannot be returned for hygiene and safety reasons. Anything damaged, expired or incorrect is replaced or refunded in full — see our Refund & Returns Policy.`)] },
      { heading: 'What if an item is out of stock?', body: [p('Stock shown on the site is live. If something sells out between your order and dispatch, we will contact you and either hold the order or refund that item in full.')] },
      { heading: 'Do I need to create an account?', body: [p('No. You can check out as a guest. Your orders are linked to the email address you use, and you can look them up on the account page with that address.')] },
    ],
  },
};

export const policyRoutes = Object.keys(policies);
