import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DataTable, type DataTableColumn } from "../DataTable";

interface SampleRow {
  id: string;
  name: string;
  amount: number;
  status: string;
}

const SAMPLE_DATA: SampleRow[] = [
  { id: "row-1", name: "Sorghum", amount: 300, status: "active" },
  { id: "row-2", name: "Cocoa", amount: 100, status: "disputed" },
  { id: "row-3", name: "Maize", amount: 200, status: "pending" },
];

const COLUMNS: DataTableColumn<SampleRow>[] = [
  {
    id: "name",
    header: "Commodity",
    sortable: true,
    isRowHeader: true,
    sortAccessor: (row) => row.name,
    cell: (row) => row.name,
  },
  {
    id: "amount",
    header: "Amount",
    sortable: true,
    sortAccessor: (row) => row.amount,
    cell: (row) => `${row.amount} cNGN`,
  },
  {
    id: "status",
    header: "Status",
    cell: (row) => row.status,
  },
];

describe("DataTable", () => {
  it("renders a table caption, scope='col' headers, scope='row' cells, and aria-sort attributes", () => {
    const { container } = render(
      <DataTable
        caption="Agricultural trades"
        columns={COLUMNS}
        data={SAMPLE_DATA}
        keyExtractor={(row) => row.id}
        itemLabel={{ singular: "trade", plural: "trades" }}
      />,
    );

    const table = screen.getByRole("table", { name: "Agricultural trades" });
    expect(table).toBeInTheDocument();
    expect(table.querySelector("caption")).toHaveTextContent("Agricultural trades");

    const columnHeaders = within(table).getAllByRole("columnheader");
    expect(columnHeaders).toHaveLength(3);
    columnHeaders.forEach((header) => {
      expect(header).toHaveAttribute("scope", "col");
    });

    expect(columnHeaders[0]).toHaveAttribute("aria-sort", "none");
    expect(columnHeaders[1]).toHaveAttribute("aria-sort", "none");
    expect(columnHeaders[2]).not.toHaveAttribute("aria-sort");

    const rowHeaders = container.querySelectorAll('tbody th[scope="row"]');
    expect(rowHeaders).toHaveLength(3);
  });

  it("toggles aria-sort, reorders rows, and announces count via live region using keyboard", async () => {
    const user = userEvent.setup();
    render(
      <DataTable
        caption="Agricultural trades"
        columns={COLUMNS}
        data={SAMPLE_DATA}
        keyExtractor={(row) => row.id}
        itemLabel={{ singular: "trade", plural: "trades" }}
      />,
    );

    const statusRegion = screen.getByRole("status");
    expect(statusRegion).toHaveAttribute("aria-live", "polite");
    expect(statusRegion).toHaveTextContent("Showing 3 trades.");

    const amountButton = screen.getByRole("button", { name: "Amount" });
    const amountHeader = amountButton.closest("th")!;
    expect(amountHeader).toHaveAttribute("aria-sort", "none");

    // Keyboard toggle with Enter -> ascending
    amountButton.focus();
    await user.keyboard("{Enter}");

    expect(amountHeader).toHaveAttribute("aria-sort", "ascending");
    expect(statusRegion).toHaveTextContent(
      "Showing 3 trades, sorted by Amount ascending.",
    );

    let bodyRows = screen.getAllByRole("row").slice(1);
    expect(bodyRows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Cocoa"),
      expect.stringContaining("Maize"),
      expect.stringContaining("Sorghum"),
    ]);

    // Keyboard toggle with Space -> descending
    await user.keyboard(" ");

    expect(amountHeader).toHaveAttribute("aria-sort", "descending");
    expect(statusRegion).toHaveTextContent(
      "Showing 3 trades, sorted by Amount descending.",
    );

    bodyRows = screen.getAllByRole("row").slice(1);
    expect(bodyRows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Sorghum"),
      expect.stringContaining("Maize"),
      expect.stringContaining("Cocoa"),
    ]);
  });

  it("announces updated result counts when filtered data changes", () => {
    const { rerender } = render(
      <DataTable
        caption="Agricultural trades"
        columns={COLUMNS}
        data={SAMPLE_DATA}
        keyExtractor={(row) => row.id}
        itemLabel={{ singular: "trade", plural: "trades" }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Showing 3 trades.");

    rerender(
      <DataTable
        caption="Agricultural trades"
        columns={COLUMNS}
        data={[SAMPLE_DATA[1]]}
        keyExtractor={(row) => row.id}
        itemLabel={{ singular: "trade", plural: "trades" }}
        filterSummary="disputed"
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 1 trade (filtered by disputed).",
    );
  });

  it("renders custom emptyState and announces 0 results when data is empty", () => {
    render(
      <DataTable
        caption="Agricultural trades"
        columns={COLUMNS}
        data={[]}
        keyExtractor={(row) => row.id}
        itemLabel={{ singular: "trade", plural: "trades" }}
        emptyState={<p>No matching trades</p>}
      />,
    );

    expect(screen.getByText("No matching trades")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 0 trades.");
  });
});
