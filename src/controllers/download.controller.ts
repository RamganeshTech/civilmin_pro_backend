import { getSignedUrlForKey } from "../config/awssdk.js";
import {type Response} from "express"
import type { RoleBasedRequest } from "../utils/utils.js";

export const downloadProof = async (req: RoleBasedRequest, res: Response) => {
  try {
    const { key } = req.query;

    if (!key || typeof key !== "string") {
      return res.status(400).json({ message: "File key is required", ok: false });
    }

    const downloadUrl = await getSignedUrlForKey(key); // <-- await added

    return res.status(200).json({
      url: downloadUrl,
      message: "Link expires in 15 minutes",
      ok: true,
    });
  } catch (error: any) {
    console.error(error);
    if (res.headersSent) {
      console.warn("Headers were already sent. Skipping duplicate error response handling.");
      return;
    }
    return res.status(500).json({ message: "Error generating download link" });
  }
};


// in the forntend 


// import { useState } from "react";

// export const useDownloadFile = () => {
//   const [loading, setLoading] = useState(false);
//   const [error, setError] = useState<string | null>(null);

//   const triggerDownload = async (key: string, filename?: string) => {
//     setLoading(true);
//     setError(null);
//     try {
//       const res = await fetch(`/api/download?key=${encodeURIComponent(key)}`);
//       const data = await res.json();

//       if (!data.ok) throw new Error(data.message || "Failed to get download link");

//       const a = document.createElement("a");
//       a.href = data.url;
//       a.download = filename || "";
//       document.body.appendChild(a);
//       a.click();
//       a.remove();
//     } catch (err: any) {
//       setError(err.message || "Download failed");
//     } finally {
//       setLoading(false);
//     }
//   };

//   return { triggerDownload, loading, error };
// };


// const { triggerDownload, loading } = useDownloadFile();

// <button onClick={() => triggerDownload(photo.key, photo.originalName)} disabled={loading}>
//   Download
// </button>