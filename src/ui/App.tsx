import { useEffect } from 'react';
import type { OperationDef } from '../core/types';
import { MODULES } from '../modules';
import { homePath, onLinkClick, toolPath, useRoute, withBase } from './router';
import { registry } from './runtime';
import { Workspace } from './Workspace';

const SITE = 'Universal File Studio';

export function App() {
  const route = useRoute();
  const tool = route.page === 'tool' ? registry.get(route.opId) : undefined;

  useEffect(() => {
    document.title = tool ? `${tool.title} — private, in your browser | ${SITE}` : SITE;
    document.querySelector('meta[name="description"]')?.setAttribute(
      'content',
      tool
        ? `${tool.description} Free, and your files never leave your device.`
        : 'PDF, image, ZIP, CSV/JSON/XML/YAML and file tools. Everything runs on your device — files are never uploaded.',
    );
  }, [tool]);

  return (
    <>
      <header className="site-header">
        <a href={homePath()} className="brand" onClick={onLinkClick}>
          <img src={withBase('/favicon.svg')} alt="" width="28" height="28" />
          <span>File Studio</span>
        </a>
        <span className="badge" title="All processing happens in this browser tab. Files are never sent to a server.">
          100% on-device
        </span>
      </header>
      <main className="container">
        {route.page === 'home' && <Home />}
        {route.page === 'tool' && tool && <ToolPage tool={tool} />}
        {(route.page === 'not-found' || (route.page === 'tool' && !tool)) && <NotFound />}
      </main>
      <footer className="site-footer container">
        <p className="muted small">
          Files are processed locally with Web Workers. No uploads, no accounts, no tracking. Works offline once loaded.
        </p>
      </footer>
    </>
  );
}

function Home() {
  return (
    <>
      <section className="hero">
        <h1>Every file task, one private studio.</h1>
        <p className="lead">Drop any files to see what you can do: PDFs, images, ZIPs, CSV/JSON/XML/YAML and more. Process one file or hundreds, chain steps into reusable recipes, and download the results. Nothing leaves your device.</p>
      </section>
      <Workspace />
      <ToolDirectory />
    </>
  );
}

function ToolPage({ tool }: { tool: OperationDef }) {
  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <a href={homePath()} onClick={onLinkClick}>All tools</a> <span aria-hidden="true">/</span> {MODULES.find((m) => m.id === tool.module)?.title}
      </nav>
      <section className="hero hero-tool">
        <h1>{tool.title}</h1>
        <p className="lead">{tool.description}</p>
      </section>
      <Workspace tool={tool} />
      <ToolDirectory current={tool.id} />
    </>
  );
}

function ToolDirectory({ current }: { current?: string }) {
  return (
    <section className="directory" aria-labelledby="directory-heading">
      <h2 id="directory-heading">{current ? 'More tools' : 'All tools'}</h2>
      <div className="directory-grid">
        {MODULES.map((m) => (
          <div key={m.id}>
            <h3>{m.title}</h3>
            <ul>
              {registry
                .list()
                .filter((op) => op.module === m.id)
                .map((op) => (
                  <li key={op.id}>
                    <a href={toolPath(op.id)} onClick={onLinkClick} aria-current={op.id === current ? 'page' : undefined}>
                      {op.title}
                    </a>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function NotFound() {
  return (
    <section className="hero">
      <h1>Page not found</h1>
      <p>
        <a href={homePath()} onClick={onLinkClick}>Go to all tools</a>
      </p>
    </section>
  );
}
