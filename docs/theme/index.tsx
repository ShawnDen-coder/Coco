import { useFrontmatter } from "@rspress/core/runtime";
import { DocContent, Link } from "@rspress/core/theme-original";
import "./home.css";

export * from "@rspress/core/theme-original";

// The default home renders only frontmatter, and its cards handle mouse clicks only.
export function HomeFeature() {
  const { frontmatter } = useFrontmatter();
  return (
    <main className="coco-home">
      <div className="coco-paths">
        {frontmatter.features?.map(({ title, details, link }) => (
          <Link key={link} href={link} className="coco-path">
            <h2>
              {title} <span aria-hidden="true">→</span>
            </h2>
            <p>{details}</p>
          </Link>
        ))}
      </div>
      <div className="rp-doc rspress-doc">
        <DocContent isOverviewPage />
      </div>
    </main>
  );
}
