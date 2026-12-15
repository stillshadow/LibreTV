import { ScreenHome } from '@/components/screen-home';
import './screen.css';

// Every entry point (including old bookmarks) goes through the same private gate.
export default function HomePage() {
  return <ScreenHome />;
}
