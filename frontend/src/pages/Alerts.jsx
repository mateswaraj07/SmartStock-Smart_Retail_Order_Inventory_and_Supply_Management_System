import { useEffect, useState } from "react";
import { useAuth } from "../auth";
import { getRead, markRead, markUnread } from "../alertsRead";
import { Async, Badge, Empty, Page, useFetch } from "../ui";

export function AlertsPage() {
  const { user } = useAuth();
  const res = useFetch("/alerts/");
  const [read, setRead] = useState(() => getRead(user));
  const [tab, setTab] = useState("Unread");
  useEffect(() => {                                   // keep in step with the bell in the menu
    const sync = () => setRead(getRead(user));
    window.addEventListener("alerts-read", sync);
    return () => window.removeEventListener("alerts-read", sync);
  }, [user]);

  return (
    <Page title="Alerts" actions={<span className="text-muted small">Built from your live stock, requests and payments</span>}>
      <Async res={res}>{({ results }) => {
        const unread = results.filter((a) => !read.has(a.key));
        const shown = tab === "Unread" ? unread : results;
        return (
          <>
            <div className="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
              <ul className="nav nav-pills">{["Unread", "All"].map((t) => (
                <li key={t} className="nav-item"><button className={`nav-link ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>{t} ({t === "Unread" ? unread.length : results.length})</button></li>))}</ul>
              <button className="btn btn-outline-primary btn-sm" disabled={!unread.length} onClick={() => markRead(user, unread.map((a) => a.key))}><i className="bi bi-check2-all" /> Mark all as read</button>
            </div>
            {shown.length ? (
              <div className="list-group">{shown.map((a) => {
                const isRead = read.has(a.key);
                return (
                  <div key={a.key} className={`list-group-item d-flex gap-3 align-items-start ${isRead ? "bg-light text-muted" : "border-start border-4 border-primary"}`}>
                    <div style={{ width: 90 }}><Badge s={a.type} /></div>
                    <div className="flex-grow-1"><div className={isRead ? "" : "fw-semibold"}>{a.title}</div><div className="small">{a.message}</div></div>
                    {isRead
                      ? <button className="btn btn-sm btn-link text-nowrap" onClick={() => markUnread(user, a.key)}>Mark as unread</button>
                      : <button className="btn btn-sm btn-outline-secondary text-nowrap" onClick={() => markRead(user, [a.key])}><i className="bi bi-check2" /> Mark as read</button>}
                  </div>);
              })}</div>
            ) : <Empty text={tab === "Unread" ? "No unread alerts. You are all caught up." : "Nothing needs your attention."} />}
          </>);
      }}</Async>
    </Page>
  );
}
