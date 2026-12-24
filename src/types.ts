export interface CatalogItem {
  id: string;
  name: string;
  cleanTitle: string;
  author: string;
  year: string;
  publisher: string;
  faculty: string;
  topic: string;
  genre: string;
  extension: string;
  size: number;
  timestamp: number;
  folderPath: string[];
  megaUrl: string;
  source?: 'mega' | 'drive';
  driveUrl?: string;
  lastModified?: string;
  searchIndex?: string;
  megaKey?: string;
}

export interface FacetCount {
  name: string;
  count: number;
}

export interface CatalogResponse {
  rootName: string;
  url: string;
  totalFiles: number;
  totalFolders: number;
  fetchedAt: number;
  facets: {
    faculties: FacetCount[];
    topics: FacetCount[];
    genres: FacetCount[];
    extensions: FacetCount[];
    publishers: FacetCount[];
  };
  items: CatalogItem[];
}

export type CitationFormat = 'APA' | 'MLA' | 'Chicago' | 'ISO690' | 'BibTeX';

export interface CitationMetadata {
  id: string;
  title: string;
  author: string;
  year: string;
  publisher: string;
  city: string;
  edition: string;
  url: string;
  topic: string;
  format: string;
}
