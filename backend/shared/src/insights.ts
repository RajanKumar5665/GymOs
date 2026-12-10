export interface RetentionMember {
  id: string;
  fullName: string;
  branchName: string;
  endDate: string;
  lastVisitAt: string | null;
  lapsing: boolean;
  absent: boolean;
}

export interface GstAmounts {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface GstInvoiceRow extends GstAmounts {
  id: string;
  invoiceNumber: string;
  date: string;
  branchName: string;
  placeOfSupply: string | null;
}

export interface GstRegister {
  totals: GstAmounts & { invoiceCount: number };
  invoices: GstInvoiceRow[];
}
