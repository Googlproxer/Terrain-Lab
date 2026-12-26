import { MapEditor } from '@/components/map-editor';
import { loadStarter } from './starter';

/** A Server Component: it runs once, during the build, and only its output reaches the browser. */
export default async function Page() {
  return <MapEditor starter={await loadStarter()} />;
}
