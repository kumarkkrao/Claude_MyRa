import { GetApp } from '@/components/GetApp';
import { JsonLd } from '@/components/JsonLd';
import { getSite } from '@/lib/api';
import { DESCRIPTION, FAQ, HOW_IT_WORKS, SITE_NAME, TAGLINE } from '@/lib/content';

export const metadata = { alternates: { canonical: '/' } };

export default async function Home() {
  const site = await getSite();
  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: FAQ.map((f) => ({
            '@type': 'Question',
            name: f.q,
            acceptedAnswer: { '@type': 'Answer', text: f.a },
          })),
        }}
      />
      <section className="card" style={{ padding: '28px 24px' }}>
        <h1>
          {SITE_NAME}: {TAGLINE}
        </h1>
        <p>{DESCRIPTION}</p>
        <GetApp site={site} />
      </section>

      <h2>How MERA works</h2>
      <div className="steps">
        {HOW_IT_WORKS.map((s, i) => (
          <div key={s.title} className="card">
            <h3>
              {i + 1}. {s.title}
            </h3>
            <p className="muted" style={{ margin: 0 }}>
              {s.text}
            </p>
          </div>
        ))}
      </div>

      <h2>Questions and answers</h2>
      {FAQ.map((f) => (
        <details key={f.q} className="card faq" open>
          <summary>{f.q}</summary>
          <p style={{ marginBottom: 0 }}>{f.a}</p>
        </details>
      ))}
    </>
  );
}
