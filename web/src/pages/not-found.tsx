import { PAGES } from "../lib/meta.ts";
import { PageHead } from "../components/ui.tsx";
import { Link, usePage } from "../lib/router.tsx";

export function NotFound({ message = "There is no page at this address." }: { message?: string }) {
  usePage(PAGES.notFound.title, PAGES.notFound.description);
  return (
    <>
      <PageHead title="Page not found" lede={message} />
      <div className="wrap page-body">
        <ul className="links">
          <li><Link to="/">Ask a question</Link></li>
          <li><Link to="/companies">See the companies covered</Link></li>
        </ul>
      </div>
    </>
  );
}

export default function NotFoundPage() {
  return <NotFound />;
}
