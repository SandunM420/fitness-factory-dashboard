import Link from '../components/Link.jsx';
import { policies } from '../content/policies.js';
import { business } from '../business.js';

// Renders a published policy document. Nothing here warns about unfinished
// details on purpose: customers should never see build notes. The guard is in
// scripts/assemble-build.mjs, which refuses to assemble a deployable site
// while any detail in business.js is still a placeholder.
export default function InfoPage({ type }) {
  const doc = policies[type] || policies.faq;
  return (
    <section className="page section-pad narrow policy-page">
      <p className="eyebrow">{type === 'faq' || type === 'contact' ? 'Support' : 'Legal'}</p>
      <h1>{doc.title}</h1>
      <h2>{doc.lead}</h2>
      <p className="policy-updated">Last updated {business.lastUpdated}</p>

      {doc.sections.map((section) => (
        <section className="policy-section" key={section.heading}>
          <h3>{section.heading}</h3>
          {section.body.map((block, index) => (block.type === 'ul'
            ? <ul key={index}>{block.items.map((item) => <li key={item}>{item}</li>)}</ul>
            : <p key={index}>{block.text}</p>))}
        </section>
      ))}

      <nav className="policy-links" aria-label="Other policies">
        <Link href="/returns">Refund &amp; Returns Policy</Link>
        <Link href="/privacy">Privacy Policy</Link>
        <Link href="/terms">Terms &amp; Conditions</Link>
        <Link href="/delivery">Delivery</Link>
        <Link href="/contact">Contact</Link>
      </nav>
    </section>
  );
}
