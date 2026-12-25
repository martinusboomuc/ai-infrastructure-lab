import { type Dataset, RAW_DATASETS, READY_DATASET, size, totalBytes } from "../datasets";

const COLORS = ["#8f63d8", "#1f9f9f", "#c9962a"];

function Files({ dataset, color }: { dataset: Dataset; color: string }) {
  const total = totalBytes(dataset.files);
  return (
    <section>
      <h3>
        {dataset.title} <span>{size(total)}</span>
      </h3>
      <p>{dataset.text}</p>
      <div className="shares" aria-hidden="true">
        {dataset.files.map(({ path, bytes }) => (
          // Grows by its size, so the gaps between the files do not push the last one out.
          <i key={path} style={{ flex: `${bytes / total} 1 0`, color }}>
            <i style={{ width: "100%" }} />
          </i>
        ))}
      </div>
      <dl>
        {dataset.files.map(({ path, name, bytes }) => (
          <div key={path}>
            <dt title={path}>{name}</dt>
            <dd>{size(bytes)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// The data the models learned from, on the machine that keeps it.
export function Datasets() {
  return (
    <section className="datasets" aria-labelledby="datasets">
      <h2 id="datasets">Datasets on this machine</h2>
      <p>
        In a normal folder (mlops/data) on this machine&apos;s part of the SSD, not inside a container.
        Docker runs MLflow and its database beside it. The models are trained here, next to the data.
      </p>
      <div className="hardware">
        {[...RAW_DATASETS, READY_DATASET].map((dataset, index) => (
          <Files key={dataset.title} dataset={dataset} color={COLORS[index]} />
        ))}
      </div>
    </section>
  );
}
