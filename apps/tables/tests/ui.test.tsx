import * as React from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, ProductFooter, ProductHeader, State } from "@unmetered/ui";

describe("shared UI semantics", () => {
  it("renders button variants, disabled state and Radix composition", () => {
    const primary = renderToStaticMarkup(
      <Button variant="primary" disabled>
        Capture
      </Button>,
    );
    expect(primary).toContain("disabled");
    expect(primary).toContain("bg-[var(--accent)]");
    const link = renderToStaticMarkup(
      <Button asChild>
        <a href="/workspace">Workspace</a>
      </Button>,
    );
    expect(link).toContain('<a href="/workspace"');
    expect(link).not.toContain("<button");
  });
  it("identifies loading and error announcements", () => {
    expect(
      renderToStaticMarkup(
        <State kind="loading" title="Loading">
          Please wait
        </State>,
      ),
    ).toContain('role="status"');
    expect(
      renderToStaticMarkup(
        <State kind="error" title="Error">
          Try again
        </State>,
      ),
    ).toContain('role="alert"');
  });
  it("renders a supplied product name and only supplied links", () => {
    expect(React.isValidElement(<ProductHeader name="Example" />)).toBe(true);
    expect(renderToStaticMarkup(<ProductHeader name="Example" />)).toContain(
      "Example",
    );
    expect(renderToStaticMarkup(<ProductFooter />)).not.toContain("<a ");
    expect(
      renderToStaticMarkup(
        <ProductFooter
          links={[{ label: "Support", href: "https://example.com" }]}
        />,
      ),
    ).toContain('href="https://example.com"');
  });
});
