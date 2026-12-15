/** @type {import('next').NextConfig} */
const nextConfig = {
  // Do not let "next dev" write an AGENTS.md file into the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
