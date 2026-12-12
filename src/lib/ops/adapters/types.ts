export interface CrmAdapter {
  searchCustomers(q: string): Promise<string>
  createTicket(input: { subject: string; body: string; customerPhone?: string }): Promise<string>
  updateRecord(resource: string, id: string, patch: Record<string, unknown>): Promise<string>
}

export interface MonitorAdapter {
  getAlerts(): Promise<string>
  getMetrics(clientId: string): Promise<string>
  dispatchAction(input: { agentId: string; action: string; params?: Record<string, unknown> }): Promise<string>
}

export interface PsrAdapter {
  lookupIdentity(input: { phone?: string; clientId?: string }): Promise<string>
  fix(input: { target: string; runbook: string }): Promise<string>
}

export interface AuditAdapter {
  readReport(reportId: string): Promise<string>
  runScan(input: { subnet: string; deep: boolean }): Promise<string>
}
