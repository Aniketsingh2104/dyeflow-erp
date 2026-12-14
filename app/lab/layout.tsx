// Every Lab page: the request / indent side panel (app/lab/_panel.tsx) is mounted once here.
import { LabPanelHost } from './_panel'

export default function LabLayout({ children }: { children: React.ReactNode }) {
  return <>{children}<LabPanelHost /></>
}
