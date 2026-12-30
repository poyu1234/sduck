import SwiftUI
import SwiftData

struct NewsView: View {
    @Environment(\.modelContext) private var modelContext
    @EnvironmentObject private var container: DIContainer
    @Query private var newsArticles: [NewsArticle]
    
    @State private var selectedCategory: NewsCategory = .general
    @State private var isLoading = false
    @State private var errorMessage: String?
    
    var body: some View {
        NavigationView {
            VStack {
                // Category selector
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 12) {
                        ForEach(NewsCategory.allCases, id: \.self) { category in
                            Button(category.displayName) {
                                selectedCategory = category
                                Task {
                                    await loadNews()
                                }
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 8)
                            .background(
                                selectedCategory == category ? Color.blue : Color.gray.opacity(0.3)
                            )
                            .foregroundColor(
                                selectedCategory == category ? .white : .primary
                            )
                            .cornerRadius(20)
                        }
                    }
                    .padding(.horizontal)
                }
                .padding(.vertical, 8)
                
                // News list
                if isLoading {
                    ProgressView("Loading news...")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if newsArticles.isEmpty {
                    Text("No news articles available")
                        .foregroundColor(.secondary)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    List(newsArticles) { article in
                        NewsRowView(article: article)
                            .onTapGesture {
                                openArticle(article)
                            }
                    }
                }
            }
            .navigationTitle("News")
        }
        .overlay(
            Group {
                if isLoading {
                    ProgressView("Loading...")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Color.black.opacity(0.3))
                }
            }
        )
        .alert("Error", isPresented: Binding<Bool>(
            get: { errorMessage != nil },
            set: { _ in errorMessage = nil }
        )) {
            Button("OK") {
                errorMessage = nil
            }
        } message: {
            Text(errorMessage ?? "")
        }
        .onAppear {
            Task {
                await loadNews()
            }
        }
    }
    
    private func openArticle(_ article: NewsArticle) {
        if let urlString = article.url, let url = URL(string: urlString) {
            #if os(macOS)
            NSWorkspace.shared.open(url)
            #else
            UIApplication.shared.open(url)
            #endif
        }
    }
    
    private func loadNews() async {
        isLoading = true
        errorMessage = nil
        
        // Mock news loading since we don't have a real news service
        do {
            try await Task.sleep(nanoseconds: 1_000_000_000) // 1 second delay
            // In a real app, this would fetch news from the API
        } catch {
            errorMessage = "Failed to load news: \(error.localizedDescription)"
        }
        
        isLoading = false
    }
}

struct NewsRowView: View {
    let article: NewsArticle
    
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text(article.title)
                        .font(.headline)
                        .lineLimit(2)
                    
                    Text(article.content)
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                        .lineLimit(3)
                    
                    HStack {
                        Text(article.source)
                            .font(.caption)
                            .foregroundColor(.blue)
                        
                        Spacer()
                        
                        Text("Recently")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                }
                
                Spacer()
                
                if let imageURL = article.imageURL, !imageURL.isEmpty {
                    AsyncImage(url: URL(string: imageURL)) { image in
                        image
                            .resizable()
                            .aspectRatio(contentMode: .fill)
                    } placeholder: {
                        Rectangle()
                            .fill(Color.gray.opacity(0.3))
                    }
                    .frame(width: 80, height: 60)
                    .cornerRadius(8)
                }
            }
        }
        .padding(.vertical, 4)
    }
}

enum NewsCategory: String, CaseIterable {
    case general = "general"
    case business = "business"
    case technology = "technology"
    case sports = "sports"
    case entertainment = "entertainment"
    
    var displayName: String {
        switch self {
        case .general:
            return "General"
        case .business:
            return "Business"
        case .technology:
            return "Technology"
        case .sports:
            return "Sports"
        case .entertainment:
            return "Entertainment"
        }
    }
}

#Preview {
    NewsView()
        .modelContainer(for: [NewsArticle.self], inMemory: true)
        .environmentObject(DIContainer.shared)
}
