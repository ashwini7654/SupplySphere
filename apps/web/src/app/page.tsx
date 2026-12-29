const DOMAINS = [
  {
    name: "Procurement",
    description:
      "Supplier onboarding, purchase requisitions, RFQ workflows, and purchase order lifecycle tracking.",
  },
  {
    name: "Warehouse Management",
    description:
      "Multi-warehouse inventory ledger, bin locations, receiving, putaway, and cycle counting.",
  },
  {
    name: "Production Planning",
    description:
      "Material requirements planning (MRP), work order scheduling, BOM explosion, and capacity balancing.",
  },
  {
    name: "Quality Management",
    description:
      "Incoming inspection plans, non-conformance reports (NCR), CAPA tracking, and lot traceability.",
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto max-w-5xl px-6 py-16">
      <header className="mb-12 border-b border-slate-200 pb-8">
        <p className="text-sm font-semibold uppercase tracking-wider text-sky-700">
          SupplySphere Platform
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">
          Operations Control Center
        </h1>
        <p className="mt-3 max-w-2xl text-slate-600">
          End-to-end orchestration across procurement, warehouse inventory,
          production planning, and quality assurance.
        </p>
      </header>

      <section className="grid gap-6 sm:grid-cols-2">
        {DOMAINS.map((domain) => (
          <div
            key={domain.name}
            className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <h2 className="text-lg font-semibold text-slate-900">
              {domain.name}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {domain.description}
            </p>
          </div>
        ))}
      </section>
    </main>
  );
}
