import { useParams } from "react-router-dom";
import { Navigate } from "../../../admin-router";

/**
 * Opening an entry. Every entry, of every type, is edited in the block
 * editor with its settings and any plugin data (product details, say) in the
 * sidebar beside the canvas. This address stays for links and bookmarks.
 */
export default function EditContentPage() {
  const { id = "" } = useParams<{ id: string }>();
  return <Navigate to={`/admin/content/${encodeURIComponent(id)}/builder`} replace />;
}
