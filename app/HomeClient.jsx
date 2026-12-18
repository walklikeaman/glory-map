"use client";

import dynamic from "next/dynamic";

// No loading screen of its own: the server page (app/page.jsx) renders the loading mark
// and the plain-text intro, and the map covers them when it mounts.
const SceneMapApp = dynamic(() => import("./components/SceneMapApp"), {
  ssr: false,
  loading: () => null,
});

export default function HomeClient() {
  return <SceneMapApp />;
}
