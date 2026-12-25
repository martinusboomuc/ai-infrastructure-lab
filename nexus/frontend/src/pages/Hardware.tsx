import type { ReactNode } from "react";
import type { HostHealth } from "../api";
import { amount, inGb, ramShares, type Share, SSD_GB, ssdShares } from "../hardware";

// One bar for the whole, one block per share, and in each block how much of it is in use.
function Part({
  title,
  total,
  shares,
  rest,
  children,
}: {
  title: string;
  total: number;
  shares: Share[];
  // The part no share takes.
  rest: [name: string, value: string];
  children: ReactNode;
}) {
  return (
    <section>
      <h2>
        {title} <span>{Math.round(total)} GB</span>
      </h2>
      <p>{children}</p>
      <div className="shares" aria-hidden="true">
        {shares.map(({ name, color, size, used }) => (
          <i key={name} style={{ width: `${(size / total) * 100}%`, color }}>
            <i style={{ width: `${Math.min(100, ((used ?? size) / size) * 100)}%` }} />
          </i>
        ))}
      </div>
      <dl>
        {shares.map(({ name, color, size, used }) => (
          <div key={name}>
            <dt>
              <i aria-hidden="true" style={{ background: color }} />
              {name}
            </dt>
            <dd>{amount(used, size)}</dd>
          </div>
        ))}
        <div>
          <dt>
            <i aria-hidden="true" className="rest" />
            {rest[0]}
          </dt>
          <dd>{rest[1]}</dd>
        </div>
      </dl>
    </section>
  );
}

// How the physical server is divided between its machines, and what each kind of memory is for.
export function Hardware({ health }: { health: (id: string) => HostHealth | null | undefined }) {
  const server = health("pve01");
  const ram = inGb(server?.memory_total_bytes) ?? 16;
  const ramFree = ram - (inGb(server?.memory_used_bytes) ?? ram);
  const hdd = inGb(server?.hdd_total_bytes);
  const hddUsed = inGb(server?.hdd_used_bytes) ?? 0;
  const given = (shares: Share[]) => shares.reduce((sum, { size }) => sum + size, 0);
  const memory = ramShares(health);
  const ssd = ssdShares(health);

  return (
    <div className="hardware">
      <Part
        title="RAM"
        total={ram}
        shares={memory}
        rest={[
          "Proxmox and reserve",
          `${Math.round(ram - given(memory))} GB${ramFree > 0 ? `, ${ramFree.toFixed(1)} free` : ""}`,
        ]}
      >
        What running programs work in. Each machine has a fixed share, so none can take another's.
      </Part>
      <Part
        title="SSD"
        total={SSD_GB}
        shares={ssd}
        rest={["Not given out", `${SSD_GB - given(ssd)} GB`]}
      >
        The fast disk. The three machines, their databases and Proxmox itself are stored on it.
      </Part>
      {hdd !== null && (
        <Part
          title="HDD"
          total={hdd}
          shares={[{ name: "In use", color: "#1f9f9f", size: hddUsed, used: null }]}
          rest={["Free", `${Math.round(hdd - hddUsed)} GB`]}
        >
          The large, slower disk, for data that is rarely read.{" "}
          {hddUsed < 1
            ? "Nothing is stored on it yet."
            : "It keeps the daily backups of the three machines."}
        </Part>
      )}
    </div>
  );
}
