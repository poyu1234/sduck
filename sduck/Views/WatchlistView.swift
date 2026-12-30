import SwiftUI
import SwiftData

struct WatchlistView: View {
    @Environment(\.modelContext) private var modelContext
    @Query private var watchlistItems: [WatchlistItem]
    
    @State private var showingAddStock = false
    @State private var isLoading = false
    @State private var errorMessage: String?
    
    var body: some View {
        NavigationView {
            VStack {
                if watchlistItems.isEmpty {
                    emptyStateView
                } else {
                    watchlistContent
                }
            }
            .navigationTitle("Watchlist")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button(action: { showingAddStock = true }) {
                        Image(systemName: "plus")
                    }
                }
                
                ToolbarItem(placement: .cancellationAction) {
                    Button(action: refreshPrices) {
                        Image(systemName: "arrow.clockwise")
                    }
                    .disabled(isLoading)
                }
            }
            .sheet(isPresented: $showingAddStock) {
                AddToWatchlistView { symbol in
                    addToWatchlist(symbol: symbol)
                }
            }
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
    }
    
    private var watchlistContent: some View {
        List {
            ForEach(watchlistItems, id: \.id) { item in
                WatchlistRowView(item: item)
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        Button("Remove", role: .destructive) {
                            removeFromWatchlist(item)
                        }
                    }
            }
        }
    }
    
    private var emptyStateView: some View {
        VStack(spacing: 20) {
            Image(systemName: "eye")
                .font(.system(size: 60))
                .foregroundColor(.gray)
            
            Text("No Stocks in Watchlist")
                .font(.title2)
                .fontWeight(.semibold)
            
            Text("Add stocks you want to monitor")
                .font(.body)
                .foregroundColor(.secondary)
                .multilineTextAlignment(.center)
            
            Button("Add Stock") {
                showingAddStock = true
            }
            .buttonStyle(.borderedProminent)
        }
        .padding()
    }
    
    private func addToWatchlist(symbol: String) {
        isLoading = true
        
        Task {
            do {
                await MainActor.run {
                    let watchlistItem = WatchlistItem(
                        tickerSymbol: symbol,
                        assetName: symbol, // Use symbol as name for now
                        market: .us // Default to US market
                    )
                    
                    modelContext.insert(watchlistItem)
                    
                    do {
                        try modelContext.save()
                    } catch {
                        errorMessage = "Failed to add to watchlist: \(error.localizedDescription)"
                    }
                    
                    isLoading = false
                }
            } catch {
                await MainActor.run {
                    errorMessage = "Failed to add stock: \(error.localizedDescription)"
                    isLoading = false
                }
            }
        }
    }
    
    private func removeFromWatchlist(_ item: WatchlistItem) {
        modelContext.delete(item)
        
        do {
            try modelContext.save()
        } catch {
            errorMessage = "Failed to remove from watchlist: \(error.localizedDescription)"
        }
    }
    
    private func refreshPrices() {
        isLoading = true
        
        Task {
            // Mock refresh since we don't have real market data service
            do {
                try await Task.sleep(nanoseconds: 1_000_000_000) // 1 second
            } catch {
                // Handle sleep error if needed
            }
            
            await MainActor.run {
                isLoading = false
            }
        }
    }
}

struct WatchlistRowView: View {
    let item: WatchlistItem
    @State private var currentPrice: Double = 0.0
    @State private var previousPrice: Double = 0.0
    
    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 4) {
                Text(item.tickerSymbol)
                    .font(.headline)
                    .fontWeight(.semibold)
                
                Text(item.assetName)
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
            
            Spacer()
            
            VStack(alignment: .trailing, spacing: 4) {
                Text(currentPrice.asCurrencyString)
                    .font(.headline)
                    .fontWeight(.semibold)
                
                let change = currentPrice - previousPrice
                let changePercent = previousPrice > 0 ? (change / previousPrice) * 100 : 0
                
                HStack(spacing: 4) {
                    Image(systemName: change >= 0 ? "arrow.up" : "arrow.down")
                        .font(.caption)
                    Text(change.asCurrencyString)
                        .font(.caption)
                    Text("(\(changePercent.asPercentageString))")
                        .font(.caption)
                }
                .foregroundColor(change >= 0 ? .green : .red)
            }
        }
        .padding(.vertical, 4)
        .onAppear {
            // Mock price data
            currentPrice = Double.random(in: 50...500)
            previousPrice = currentPrice * Double.random(in: 0.95...1.05)
        }
    }
}

struct AddToWatchlistView: View {
    let onAdd: (String) -> Void
    
    @Environment(\.dismiss) private var dismiss
    @State private var symbol = ""
    @State private var showingError = false
    @State private var errorMessage = ""
    
    var body: some View {
        NavigationView {
            Form {
                Section(header: Text("Stock Symbol")) {
                    TextField("Symbol (e.g., AAPL)", text: $symbol)
                        .textFieldStyle(RoundedBorderTextFieldStyle())
                }
                
                Section {
                    Button("Add to Watchlist") {
                        addToWatchlist()
                    }
                    .disabled(!isValidInput)
                }
            }
            .navigationTitle("Add to Watchlist")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        dismiss()
                    }
                }
            }
        }
        .alert("Error", isPresented: $showingError) {
            Button("OK") { }
        } message: {
            Text(errorMessage)
        }
    }
    
    private var isValidInput: Bool {
        !symbol.isEmpty && isValidStockSymbol(symbol)
    }
    
    private func isValidStockSymbol(_ symbol: String) -> Bool {
        let trimmed = symbol.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.count >= 1 && trimmed.count <= 10 && trimmed.allSatisfy { $0.isLetter }
    }
    
    private func addToWatchlist() {
        guard !symbol.isEmpty else {
            errorMessage = "Please enter a stock symbol"
            showingError = true
            return
        }
        
        guard isValidStockSymbol(symbol) else {
            errorMessage = "Please enter a valid stock symbol (1-10 letters)"
            showingError = true
            return
        }
        
        onAdd(symbol.uppercased())
        dismiss()
    }
}

#Preview {
    WatchlistView()
        .modelContainer(for: [WatchlistItem.self], inMemory: true)
}
